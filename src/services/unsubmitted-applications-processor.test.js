import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  createUnsubmittedApplicationsSnapshots,
  holdBackUnsubmittedApplications,
  trackUnsubmittedApplicationsSnapshot,
  unsubmittedApplicationRows
} from './unsubmitted-applications-processor.js'

const application = (applicationId) => ({
  applicationType: 'woodland',
  applicationId,
  sbi: '106284736',
  grantVersion: '1.2.0',
  createdAt: '2026-11-02T09:14:22.000Z',
  lastModifiedAt: '2026-12-13T16:40:05.000Z'
})

const batch = (snapshotId, batchNumber, batchCount, ...applicationIds) => ({
  snapshotId,
  batchNumber,
  batchCount,
  applications: applicationIds.map(application)
})

const snapshotsAfter = (events, publishedAt = '2026-12-15T00:00:03.120Z') => {
  const snapshots = createUnsubmittedApplicationsSnapshots()
  events.forEach((eventData, index) =>
    holdBackUnsubmittedApplications(eventData, `file-${index}.json`, publishedAt, snapshots)
  )
  return snapshots
}

const applicationIdsAfter = (events) =>
  unsubmittedApplicationRows(snapshotsAfter(events)).map(([applicationId]) => applicationId)

describe('unsubmitted-applications-processor', () => {
  it('should write one row per application in column order', () => {
    const snapshots = snapshotsAfter([{ applications: [application('ABC-123')] }])

    expect(unsubmittedApplicationRows(snapshots)).toEqual([
      ['ABC-123', 'woodland', '106284736', '1.2.0', '2026-11-02T09:14:22.000Z', '2026-12-13T16:40:05.000Z']
    ])
  })

  it('should write a blank Application_ID when the application has none', () => {
    const { applicationId: _, ...applicationWithoutId } = application('ABC-123')
    const snapshots = snapshotsAfter([{ applications: [applicationWithoutId] }])

    expect(unsubmittedApplicationRows(snapshots)[0][0]).toBe('')
  })

  it('should treat an event without batch fields as a whole snapshot', () => {
    expect(applicationIdsAfter([{ applications: [application('A'), application('B')] }])).toEqual(['A', 'B'])
  })

  it('should replace the previous snapshot when events have no batch fields', () => {
    expect(applicationIdsAfter([{ applications: [application('A')] }, { applications: [application('B')] }])).toEqual([
      'B'
    ])
  })

  it('should join all batches of a snapshot', () => {
    expect(
      applicationIdsAfter([
        batch('snapshot-1', 1, 3, 'A'),
        batch('snapshot-1', 2, 3, 'B'),
        batch('snapshot-1', 3, 3, 'C')
      ])
    ).toEqual(['A', 'B', 'C'])
  })

  it('should replace an older snapshot with a newer complete one', () => {
    expect(
      applicationIdsAfter([
        batch('snapshot-1', 1, 1, 'A'),
        batch('snapshot-2', 1, 2, 'B'),
        batch('snapshot-2', 2, 2, 'C')
      ])
    ).toEqual(['B', 'C'])
  })

  it('should keep the previous complete snapshot when the newest one is missing a batch', () => {
    expect(applicationIdsAfter([batch('snapshot-1', 1, 1, 'A'), batch('snapshot-2', 1, 2, 'B')])).toEqual(['A'])
  })

  it('should not complete a snapshot when the same batch arrives twice', () => {
    expect(
      applicationIdsAfter([
        batch('snapshot-1', 1, 1, 'A'),
        batch('snapshot-2', 1, 2, 'B'),
        batch('snapshot-2', 1, 2, 'B')
      ])
    ).toEqual(['A'])
  })

  it('should write no rows for a snapshot with no applications', () => {
    expect(applicationIdsAfter([batch('snapshot-1', 1, 1, 'A'), batch('snapshot-2', 1, 1)])).toEqual([])
  })

  it('should write no rows when there is no snapshot', () => {
    expect(applicationIdsAfter([])).toEqual([])
  })

  describe('trackUnsubmittedApplicationsSnapshot', () => {
    const newLogger = () => ({ info: vi.fn(), warn: vi.fn() })
    const logAt = (now, publishedAt) => {
      vi.setSystemTime(new Date(now))
      const logger = newLogger()
      trackUnsubmittedApplicationsSnapshot(snapshotsAfter([batch('snapshot-1', 1, 1, 'A', 'B')], publishedAt), logger)
      return logger
    }

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-16T05:00:00.000Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it("should say which snapshot the CSV uses when today's has arrived", () => {
      const logger = logAt('2026-12-16T05:00:00.000Z', '2026-12-16T00:00:03.120Z')

      expect(logger.info).toHaveBeenCalledWith(
        'Unsubmitted applications CSV uses the snapshot published at 2026-12-16T00:00:03.120Z with 2 applications'
      )
      expect(logger.warn).not.toHaveBeenCalled()
    })

    it('should track the number of applications in the snapshot the CSV uses', () => {
      const logger = logAt('2026-12-16T05:00:00.000Z', '2026-12-16T00:00:03.120Z')

      expect(logger.info).toHaveBeenCalledWith({
        event: { type: 'event-processed', category: 'UNSUBMITTED_APPLICATIONS', reference: 'applications: 2' }
      })
    })

    it("should warn when today's snapshot has not arrived after the publisher's retries", () => {
      const logger = logAt('2026-12-16T05:00:00.000Z', '2026-12-15T00:00:03.120Z')

      expect(logger.warn).toHaveBeenCalledWith(
        'Unsubmitted applications CSV uses the snapshot published at 2026-12-15T00:00:03.120Z with 2 applications. The snapshot for 2026-12-16 has not arrived'
      )
      expect(logger.info).not.toHaveBeenCalledWith(expect.any(String))
    })

    it("should warn when today's snapshot is missing and yesterday's was sent on a retry", () => {
      const logger = logAt('2026-12-16T05:00:00.000Z', '2026-12-15T04:00:03.120Z')

      expect(logger.warn).toHaveBeenCalledWith(
        'Unsubmitted applications CSV uses the snapshot published at 2026-12-15T04:00:03.120Z with 2 applications. The snapshot for 2026-12-16 has not arrived'
      )
    })

    it("should not warn while the publisher could still be retrying today's snapshot", () => {
      const logger = logAt('2026-12-16T04:00:00.000Z', '2026-12-15T00:00:03.120Z')

      expect(logger.warn).not.toHaveBeenCalled()
      expect(logger.info).toHaveBeenCalledWith(expect.any(String))
    })

    it("should warn during the retries when yesterday's snapshot never arrived", () => {
      const logger = logAt('2026-12-16T04:00:00.000Z', '2026-12-14T00:00:03.120Z')

      expect(logger.warn).toHaveBeenCalledWith(
        'Unsubmitted applications CSV uses the snapshot published at 2026-12-14T00:00:03.120Z with 2 applications. The snapshot for 2026-12-15 has not arrived'
      )
    })

    it('should warn when a newer snapshot was incomplete and not used', () => {
      const logger = newLogger()

      trackUnsubmittedApplicationsSnapshot(
        snapshotsAfter([
          batch('snapshot-1', 1, 1, 'A'),
          batch('snapshot-2', 1, 3, 'B'),
          batch('snapshot-2', 2, 3, 'C')
        ]),
        logger
      )

      expect(logger.warn).toHaveBeenCalledWith(
        'Unsubmitted applications snapshot snapshot-2 is incomplete and was not used: received 2 of 3 batches'
      )
    })

    it('should log nothing when there is no snapshot', () => {
      const logger = newLogger()

      trackUnsubmittedApplicationsSnapshot(snapshotsAfter([]), logger)

      expect(logger.info).not.toHaveBeenCalled()
      expect(logger.warn).not.toHaveBeenCalled()
    })
  })
})
