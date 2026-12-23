import {
  AGREEMENT_CREATED,
  AGREEMENT_STATUS_CHANGED,
  APPLICATION_CREATED,
  APPLICATION_STATUS_CHANGED,
  CLAIM_SUBMITTED,
  UNSUBMITTED_APPLICATIONS
} from '@defra/grants-reporting-publisher/constants'
import {
  storeReportingProcessorsDocument,
  deleteReportingProcessorsDocument,
  getReportingProcessorsDocument
} from '#/repositories/reporting-processors-repository.js'
import { getJsonObject } from '#/common/helpers/s3.js'
import semver from 'semver'
import Joi from 'joi'

const PROCESSORS_FILE_PATH_SUFFIX = '/reporting/processors.json'

const processorsSchema = Joi.array()
  .items(
    Joi.object({
      name: Joi.string().required(),
      eventType: Joi.string()
        .valid(
          AGREEMENT_CREATED,
          AGREEMENT_STATUS_CHANGED,
          APPLICATION_CREATED,
          APPLICATION_STATUS_CHANGED,
          CLAIM_SUBMITTED,
          UNSUBMITTED_APPLICATIONS
        )
        .required(),
      eventFilterField: Joi.string().optional(),
      eventFilterValues: Joi.array().items(Joi.string()).optional(),
      columnDefinitions: Joi.array()
        .items(
          Joi.object({
            target: Joi.string().required(),
            source: Joi.string().required(),
            transform: Joi.string()
              .valid('handleOptionalAnswerColumn', 'handleBusinessNameColumn', 'handleOtherColumns')
              .optional()
          })
        )
        .required()
    }).and('eventFilterField', 'eventFilterValues')
  )
  .required()

export const processConfigMessage = async (message, logger, attributes, _sentTimestamp, db) => {
  const { grant, version, status, path } = attributes

  logger.info(`Received new config notification for grant: ${grant}, version: ${version}, status: ${status}`)

  try {
    if (await laterVersionOfReportingProcessorsExists(grant, version, db)) {
      logger.info('Skipped reporting processors update, downgrading version to remove processors is not supported')
      return
    }

    const s3BucketName = path
    const processorsConfigFile = message.find((f) => f.endsWith(PROCESSORS_FILE_PATH_SUFFIX))

    if (processorsConfigFile) {
      logger.info('Reporting processors file found in config notification')
      const reportingProcessorsDocument = await buildReportingProcessorsDocument(
        grant,
        version,
        s3BucketName,
        processorsConfigFile
      )
      await storeReportingProcessorsDocument(reportingProcessorsDocument, db)
    } else {
      logger.info('Reporting processors file not found, remove from datastore if previously stored')
      await deleteReportingProcessorsDocument(grant, db)
    }
  } catch (err) {
    logger.error(err, `Unable to process notification for grant: ${grant}, version: ${version}, status: ${status}`)
  }
}

const laterVersionOfReportingProcessorsExists = async (grant, version, db) => {
  const existingDocument = await getReportingProcessorsDocument(grant, db)
  return existingDocument?.version && semver.lt(version, existingDocument.version)
}

const buildReportingProcessorsDocument = async (grant, version, s3BucketName, processorsConfigFile) => {
  const processors = await getJsonObject(s3BucketName, processorsConfigFile)

  const { error } = processorsSchema.validate(processors, { abortEarly: false })
  if (error) {
    throw error
  }

  return { grant, version, processorsConfigFile, processors }
}
