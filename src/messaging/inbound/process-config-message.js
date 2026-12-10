import { storeReportingProcessor, deleteReportingProcessor } from '#/repositories/reporting-processor-repository.js'
import { getJsonObject } from '#/common/helpers/s3.js'

const PROCESSOR_FILE_PATH_SUFFIX = '/reporting/processor.json'

export const processConfigMessage = async (message, logger, attributes, _sentTimestamp, db) => {
  try {
    const { grant, version, status, path } = attributes

    const s3BucketName = path
    const processorConfigFile = message.find((f) => f.endsWith(PROCESSOR_FILE_PATH_SUFFIX))

    logger.info(`Received new config notification for grant: ${grant}, version: ${version}, status: ${status}`)

    if (processorConfigFile) {
      logger.info(`Reporting processor file found, grant: ${grant}`)

      const reportingProcessorDocument = await buildReportingProcessorDocument(grant, s3BucketName, processorConfigFile)

      await storeReportingProcessor({ grant, processor: reportingProcessorDocument }, db)
    } else {
      logger.info(
        `Reporting processor file not found, remove from datastore if existed in previous versions, grant: ${grant}`
      )
      await deleteReportingProcessor(grant, db)
    }
  } catch (err) {
    logger.error(err, 'Unable to process Input request:')
  }
}

const buildReportingProcessorDocument = async (grant, s3BucketName, processorConfigFile) => {
  const content = await getJsonObject(s3BucketName, processorConfigFile)
  return { grant, processorConfigFile, content }
}
