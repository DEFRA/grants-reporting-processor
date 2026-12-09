import {
  getReportingProcessor,
  storeReportingProcessor,
  deleteReportingProcessor
} from '#/repositories/reporting-processor-repository.js'

export const processConfigMessage = async (message, logger, attributes, _sentTimestamp, db) => {
  try {
    const { grant, version, status } = attributes

    logger.info(`Received new config notification for grant: ${grant}, version: ${version}, status: ${status}`)

    if (configContainsReportingProcessorFile(message)) {
      logger.info(`Reporting processor file found, grant: ${grant}`)

      const reportingProcessorFile = await fetchReportingProcessorFile(grant, version, message)

      await storeReportingProcessor({ grant, processor: reportingProcessorFile }, db)

      const processorRecord = await getReportingProcessor(grant, db) // temp
      logger.info(
        `Reporting processor stored, grant: ${grant}, processor: ${JSON.stringify(processorRecord.processor)}`
      )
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

const configContainsReportingProcessorFile = (message) => message.some((f) => f.endsWith('/reporting/processor.json'))

const fetchReportingProcessorFile = async (grant, version, message) => {
  const file = message.find((f) => f.endsWith('/reporting/processor.json'))

  const content = { text: 'some content 0.0.3' } // later, call to config broker

  return { grant, file, content }
}
