import {
  storeReportingProcessorDocument,
  deleteReportingProcessorDocument,
  getReportingProcessorDocument
} from '#/repositories/reporting-processor-repository.js'
import { getJsonObject } from '#/common/helpers/s3.js'
import semver from 'semver'

const PROCESSOR_FILE_PATH_SUFFIX = '/reporting/processor.json'

export const processConfigMessage = async (message, logger, attributes, _sentTimestamp, db) => {
  const { grant, version, status, path } = attributes

  logger.info(`Received new config notification for grant: ${grant}, version: ${version}, status: ${status}`)

  try {
    if (await laterVersionOfReportingProcessorExists(grant, version, db)) {
      logger.info('Skipped reporting processor update')
      return
    }

    const s3BucketName = path
    const processorConfigFile = message.find((f) => f.endsWith(PROCESSOR_FILE_PATH_SUFFIX))

    if (processorConfigFile) {
      logger.info('Reporting processor file found')
      const reportingProcessorDocument = await buildReportingProcessorDocument(
        grant,
        version,
        s3BucketName,
        processorConfigFile
      )
      await storeReportingProcessorDocument(reportingProcessorDocument, db)
    } else {
      logger.info('Reporting processor file not found, remove from datastore if existed in previous versions')
      await deleteReportingProcessorDocument(grant, db)
    }
  } catch (err) {
    logger.error(err, `Unable to process notification for grant: ${grant}, version: ${version}, status: ${status}`)
  }
}

const laterVersionOfReportingProcessorExists = async (grant, version, db) => {
  const existingDocument = await getReportingProcessorDocument(grant, db)
  return existingDocument?.version && semver.lt(version, existingDocument.version)
}

const buildReportingProcessorDocument = async (grant, version, s3BucketName, processorConfigFile) => {
  const processor = await getJsonObject(s3BucketName, processorConfigFile)
  return { grant, version, processorConfigFile, processor }
}
