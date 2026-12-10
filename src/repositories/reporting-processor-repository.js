const REPORTING_PROCESSORS_COLLECTION = 'reporting-processors'
const GRANT_INDEX = 'grant'

export const storeReportingProcessorDocument = async (data, db) => {
  const { grant } = data
  return db.collection(REPORTING_PROCESSORS_COLLECTION).replaceOne({ [GRANT_INDEX]: grant }, data, { upsert: true })
}

export const deleteReportingProcessorDocument = async (grant, db) => {
  return db.collection(REPORTING_PROCESSORS_COLLECTION).deleteOne({ [GRANT_INDEX]: grant })
}

export const getReportingProcessor = async (grant, db) => {
  const result = await db.collection(REPORTING_PROCESSORS_COLLECTION).findOne({ [GRANT_INDEX]: grant })
  return result?.processor
}
