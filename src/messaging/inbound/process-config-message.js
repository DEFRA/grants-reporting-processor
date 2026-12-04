export const processConfigMessage = async (_message, logger, attributes, _sentTimestamp) => {
  try {
    const { grant, version, status } = attributes

    logger.info(`Received new config notification for grant: ${grant}, version: ${version}, status: ${status}`)

    // BH check if the new config is applicable to this service
    // check for presence of a reporting file before calling config broker?
    // compare with mongo, delete it if present in mongo but not in new config?
    // BH call to config broker, stores config in mongo (only the file needed by this service)
  } catch (err) {
    logger.error(err, 'Unable to process Input request:')
  }
}
