import {
  storeReportingProcessorDocument,
  deleteReportingProcessorDocument
} from '#/repositories/reporting-processor-repository.js'
import { getJsonObject } from '#/common/helpers/s3.js'

const PROCESSOR_FILE_PATH_SUFFIX = '/reporting/processor.json'

export const processConfigMessage = async (message, logger, attributes, _sentTimestamp, db) => {
  const { grant, version, status, path } = attributes

  logger.info(`Received new config notification for grant: ${grant}, version: ${version}, status: ${status}`)

  try {
    const s3BucketName = path
    const processorConfigFile = message.find((f) => f.endsWith(PROCESSOR_FILE_PATH_SUFFIX))

    if (processorConfigFile) {
      logger.info('Reporting processor file found')
      const reportingProcessorDocument = await buildReportingProcessorDocument(grant, s3BucketName, processorConfigFile)
      await storeReportingProcessorDocument(reportingProcessorDocument, db)
    } else {
      logger.info('Reporting processor file not found, remove from datastore if existed in previous versions')
      await deleteReportingProcessorDocument(grant, db)
    }
  } catch (err) {
    logger.error(err, `Unable to process notification for grant: ${grant}, version: ${version}, status: ${status}`)
  }
}

const buildReportingProcessorDocument = async (grant, s3BucketName, processorConfigFile) => {
  const processor = await getJsonObject(s3BucketName, processorConfigFile)
  return { grant, processorConfigFile, processor }
}
