const REPORTING_PROCESSORS_COLLECTION = 'reporting-processors'
const GRANT_INDEX = 'grant'

export const getReportingProcessorsDocument = async (grant, db) => {
  return db.collection(REPORTING_PROCESSORS_COLLECTION).findOne({ [GRANT_INDEX]: grant })
}

export const storeReportingProcessorsDocument = async (data, db) => {
  const { grant } = data
  return db.collection(REPORTING_PROCESSORS_COLLECTION).replaceOne({ [GRANT_INDEX]: grant }, data, { upsert: true })
}

export const deleteReportingProcessorsDocument = async (grant, db) => {
  return db.collection(REPORTING_PROCESSORS_COLLECTION).deleteOne({ [GRANT_INDEX]: grant })
}

export const getAllReportingProcessors = async (db) => {
  const documents = await db.collection(REPORTING_PROCESSORS_COLLECTION).find({}).toArray()
  return documents.flatMap((doc) => doc.processors)
}
