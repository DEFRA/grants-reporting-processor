import { UNSUBMITTED_APPLICATIONS } from '@defra/grants-reporting-publisher/constants'
import { EVENT_PROCESSED, trackEvent } from '#/common/helpers/logging/logger.js'
import { valueOrEmptyString } from '#/common/helpers/utils.js'

export const UNSUBMITTED_APPLICATIONS_COLUMNS = [
  'Application_ID',
  'Application_type',
  'SBI',
  'Grant_version',
  'Created_dt',
  'Last_modified_dt'
]

// The publisher sends at 00:00 UTC and retries hourly until 04:00, so a day's snapshot is only due after that.
const PUBLISH_WINDOW_HOURS = 4.5
const PUBLISH_WINDOW_MS = PUBLISH_WINDOW_HOURS * 60 * 60 * 1000

export const createUnsubmittedApplicationsSnapshots = () => ({
  pending: new Map(),
  latestComplete: { applications: [] }
})

/**
 * Keeps the newest snapshot that has all of its batches. Events must arrive oldest first.
 * An event without batch fields is a whole snapshot.
 */
export const holdBackUnsubmittedApplications = (eventData, fileKey, publishedAt, snapshots) => {
  const { snapshotId = fileKey, batchNumber = 1, batchCount = 1, applications } = eventData
  const snapshot = snapshots.pending.get(snapshotId) ?? { batchCount, batches: new Map() }
  snapshot.batches.set(batchNumber, applications)
  snapshots.pending.set(snapshotId, snapshot)

  if (snapshot.batches.size === batchCount) {
    snapshots.latestComplete = { applications: [...snapshot.batches.values()].flat(), publishedAt }
    snapshots.pending.clear()
  }
}

export const unsubmittedApplicationRows = (snapshots) =>
  snapshots.latestComplete.applications.map((application) => [
    valueOrEmptyString(application.applicationId),
    application.applicationType,
    application.sbi,
    application.grantVersion,
    application.createdAt,
    application.lastModifiedAt
  ])

/**
 * Tracks the snapshot the CSV uses, and warns when a due one has not arrived or a newer one was incomplete.
 */
export const trackUnsubmittedApplicationsSnapshot = (snapshots, logger) => {
  for (const [snapshotId, { batchCount, batches }] of snapshots.pending) {
    logger.warn(
      `Unsubmitted applications snapshot ${snapshotId} is incomplete and was not used: received ${batches.size} of ${batchCount} batches`
    )
  }

  const { applications, publishedAt } = snapshots.latestComplete
  if (!publishedAt) {
    return
  }

  trackEvent(logger, EVENT_PROCESSED, UNSUBMITTED_APPLICATIONS, {
    reference: `applications: ${applications.length}`
  })

  const message = `Unsubmitted applications CSV uses the snapshot published at ${publishedAt} with ${applications.length} applications`
  const latestDueDay = new Date(Date.now() - PUBLISH_WINDOW_MS).toISOString().slice(0, 10)
  if (Date.parse(publishedAt) < Date.parse(latestDueDay)) {
    logger.warn(`${message}. The snapshot for ${latestDueDay} has not arrived`)
  } else {
    logger.info(message)
  }
}
