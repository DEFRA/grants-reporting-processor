import { describe, it, expect, vi, beforeEach } from 'vitest'
import { config } from '../config.js'
import * as fsPromises from 'node:fs/promises'
import * as fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { stringify } from 'csv-stringify'
import { processRawEvents } from './reporting-data-service.js'
import * as repo from '#/repositories/reporting-processors-repository.js'
import {
  AGREEMENT_CREATED,
  AGREEMENT_STATUS_CHANGED,
  CLAIM_SUBMITTED,
  APPLICATION_STATUS_CHANGED,
  APPLICATION_CREATED,
  UNSUBMITTED_APPLICATIONS
} from '@defra/grants-reporting-publisher/constants'
import { trackEvent } from '#/common/helpers/logging/logger.js'
import { WATER_MANAGEMENT_COLUMNS } from './water-management-processor.js'

vi.mock('#/common/helpers/logging/logger.js', () => ({
  EVENT_PROCESSED: 'event-processed',
  trackEvent: vi.fn()
}))

vi.mock('../config.js', () => ({
  config: {
    get: vi.fn()
  }
}))

vi.mock('@defra/grants-config-utils/s3-interactions', () => ({
  initialiseClient: vi.fn()
}))

vi.mock('@aws-sdk/client-s3', () => ({
  GetObjectCommand: vi.fn()
}))

vi.mock('node:fs/promises', () => ({
  mkdtemp: vi.fn().mockResolvedValue('/tmp/reporting-data-123'),
  rm: vi.fn().mockResolvedValue()
}))

vi.mock('node:fs', () => ({
  createWriteStream: vi.fn().mockReturnValue({})
}))

vi.mock('node:stream/promises', () => ({
  pipeline: vi.fn().mockResolvedValue()
}))

vi.mock('csv-stringify', () => ({
  stringify: vi.fn().mockImplementation(() => ({
    write: vi.fn(),
    end: vi.fn()
  }))
}))

vi.mock('#/repositories/reporting-processors-repository.js', () => ({
  getAllReportingProcessors: vi.fn().mockResolvedValue([])
}))

describe('reporting-data-service', () => {
  let mockLogger
  let mockS3Client
  let mockMetrics
  const mockDb = { collection: vi.fn() }

  beforeEach(() => {
    vi.clearAllMocks()
    repo.getAllReportingProcessors.mockResolvedValue([])
    mockLogger = {
      info: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn()
    }

    mockMetrics = {
      counter: vi.fn()
    }

    mockS3Client = {
      send: vi.fn()
    }

    config.get.mockImplementation((key) => {
      if (key === 'aws.region') return 'us-east-1'
      if (key === 'aws.endpointUrl') return 'http://localhost:4566'
      if (key === 'aws.s3.forcePathStyle') return true
      if (key === 'aws.s3.rawBucketName') return 'raw-bucket'
      if (key === 'processing.applicationStatusEvent.applicationTypes') return ['water-management']
      return null
    })
  })

  it('should process events and generate CSV files', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_123',
                agreementType: 'Woodland',
                agreementStatus: 'ON_HOLD',
                agreementStartDate: '2026-01-11T10:00:00.000Z',
                agreementEndDate: '2027-01-11T10:00:00.000Z',
                agreementValue: '354',
                parcels: ['PARCEL_1', 'PARCEL_2'],
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '100'
                  }
                ]
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_123',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1'
              }
            })
          )
        }
      })

    const tempDir = await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    expect(tempDir).toBe('/tmp/reporting-data-123')
    expect(fsPromises.mkdtemp).toHaveBeenCalled()
    expect(stringify).toHaveBeenCalledTimes(7)
    expect(fs.createWriteStream).toHaveBeenCalledTimes(7)
    expect(pipeline).toHaveBeenCalledTimes(7)
    expect(mockS3Client.send).toHaveBeenCalledTimes(2)

    // Check if agreement was written
    const agreementStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][2] === 'Woodland')).value
    expect(agreementStringifier.write).toHaveBeenCalledWith([
      '123456789',
      'AGREE_123',
      'Woodland',
      'LIVE',
      '2026-01-11T10:00:00.000Z',
      '2027-01-11T10:00:00.000Z',
      '354'
    ])

    // Check if parcels were written
    const parcelsStringifierIndex = vi
      .mocked(stringify)
      .mock.calls.findIndex((call) => call[0].columns.length === 2 && call[0].columns.includes('Parcel_reference'))
    const parcelsStringifier = vi.mocked(stringify).mock.results[parcelsStringifierIndex].value
    expect(parcelsStringifier.write).toHaveBeenCalledWith(['AGREE_123', 'PARCEL_1'])
    expect(parcelsStringifier.write).toHaveBeenCalledWith(['AGREE_123', 'PARCEL_2'])

    expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', AGREEMENT_CREATED, {
      reference: 'agreementId: AGREE_123'
    })
    expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', AGREEMENT_STATUS_CHANGED, {
      reference: 'agreementId: AGREE_123, status: LIVE'
    })

    expect(mockLogger.warn).not.toHaveBeenCalled()

    expect(mockLogger.info).toHaveBeenCalledWith('All CSV files finalised on disk')
  })

  it('should handle missing or empty parcels field correctly', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_NO_PARCELS',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                options: []
                // parcels is missing
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '987654321',
                agreementId: 'AGREE_EMPTY_PARCELS',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                parcels: [], // parcels is empty
                options: []
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const parcelsStringifierIndex = vi
      .mocked(stringify)
      .mock.calls.findIndex((call) => call[0].columns.includes('Parcel_reference'))
    const parcelsStringifier = vi.mocked(stringify).mock.results[parcelsStringifierIndex].value
    expect(parcelsStringifier.write).not.toHaveBeenCalled()

    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Agreement created event missing parcels: fileKey: event1.json, agreementId: AGREE_NO_PARCELS'
    )
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Agreement created event missing parcels: fileKey: event2.json, agreementId: AGREE_EMPTY_PARCELS'
    )
  })

  it('should buffer partial agreement rows and flush them to agreements stringifier', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_PARTIAL',
                agreementType: 'Woodland',
                agreementStatus: 'DRAFT',
                agreementStartDate: null,
                agreementEndDate: null,
                agreementValue: null,
                options: []
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_PARTIAL',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1',
                agreementStartDate: '2026-01-11T10:00:00.000Z',
                agreementEndDate: '2027-01-11T10:00:00.000Z',
                agreementValue: '500'
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const agreementStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_PARTIAL')).value

    expect(agreementStringifier.write).toHaveBeenCalledWith([
      '123456789',
      'AGREE_PARTIAL',
      'Woodland',
      'LIVE',
      '2026-01-11T10:00:00.000Z',
      '2027-01-11T10:00:00.000Z',
      '500'
    ])
  })

  it('should handle option data with missing optional fields in AGREEMENT_CREATED event', async () => {
    const mockFiles = [{ Key: 'event1.json' }]
    mockS3Client.send.mockResolvedValueOnce({
      Body: {
        transformToString: vi.fn().mockResolvedValue(
          JSON.stringify({
            eventData: {
              eventType: AGREEMENT_CREATED,
              sbi: '123456789',
              agreementId: 'AGREE_OPT_MINIMAL',
              agreementType: 'Woodland',
              agreementStatus: 'LIVE',
              agreementStartDate: '2026-01-01T00:00:00.000Z',
              agreementEndDate: '2027-01-01T00:00:00.000Z',
              agreementValue: '1000',
              options: [
                {
                  parcelReference: 'PARCEL_MINIMAL',
                  optionCode: 'OPT_MIN'
                }
              ]
            }
          })
        )
      }
    })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const optionDataStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_OPT_MINIMAL')).value

    expect(optionDataStringifier.write).toHaveBeenCalledWith([
      'AGREE_OPT_MINIMAL',
      'PARCEL_MINIMAL',
      '',
      'OPT_MIN',
      '',
      '',
      '',
      '',
      ''
    ])
  })

  it('should handle AGREEMENT_STATUS_CHANGED when userId is omitted', async () => {
    const mockFiles = [{ Key: 'event1.json' }]
    mockS3Client.send.mockResolvedValueOnce({
      Body: {
        transformToString: vi.fn().mockResolvedValue(
          JSON.stringify({
            eventData: {
              eventType: AGREEMENT_STATUS_CHANGED,
              agreementId: 'AGREE_NO_USER',
              agreementStatus: 'LIVE',
              statusDate: '2026-02-01T00:00:00.000Z'
            }
          })
        )
      }
    })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const transactionalStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_NO_USER')).value

    expect(transactionalStringifier.write).toHaveBeenCalledWith([
      'AGREE_NO_USER',
      'LIVE',
      '2026-02-01T00:00:00.000Z',
      ''
    ])
  })

  it('should handle AGREEMENT_STATUS_CHANGED with only agreementStartDate updating a partial row', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_START_ONLY',
                agreementType: 'Woodland',
                agreementStatus: 'DRAFT',
                agreementStartDate: null,
                agreementEndDate: null,
                agreementValue: null,
                options: []
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_START_ONLY',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1',
                agreementStartDate: '2026-01-11T10:00:00.000Z'
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const agreementStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_START_ONLY')).value

    expect(agreementStringifier.write).toHaveBeenCalledWith([
      '123456789',
      'AGREE_START_ONLY',
      'Woodland',
      'LIVE',
      '2026-01-11T10:00:00.000Z',
      '',
      ''
    ])
  })

  it('should handle AGREEMENT_STATUS_CHANGED with only agreementEndDate updating a partial row', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_END_ONLY',
                agreementType: 'Woodland',
                agreementStatus: 'DRAFT',
                agreementStartDate: null,
                agreementEndDate: null,
                agreementValue: null,
                options: []
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_END_ONLY',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1',
                agreementEndDate: '2027-01-11T10:00:00.000Z'
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const agreementStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_END_ONLY')).value

    expect(agreementStringifier.write).toHaveBeenCalledWith([
      '123456789',
      'AGREE_END_ONLY',
      'Woodland',
      'LIVE',
      '',
      '2027-01-11T10:00:00.000Z',
      ''
    ])
  })

  it('should handle AGREEMENT_STATUS_CHANGED with only agreementValue updating a partial row', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_VAL_ONLY',
                agreementType: 'Woodland',
                agreementStatus: 'DRAFT',
                agreementStartDate: null,
                agreementEndDate: null,
                agreementValue: null,
                options: []
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_VAL_ONLY',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1',
                agreementValue: '750'
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const agreementStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_VAL_ONLY')).value

    expect(agreementStringifier.write).toHaveBeenCalledWith([
      '123456789',
      'AGREE_VAL_ONLY',
      'Woodland',
      'LIVE',
      '',
      '',
      '750'
    ])
  })

  it('should handle AGREEMENT_STATUS_CHANGED without date/value updates for a partial row', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_NO_UPDATES',
                agreementType: 'Woodland',
                agreementStatus: 'DRAFT',
                agreementStartDate: null,
                agreementEndDate: null,
                agreementValue: null,
                options: []
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_NO_UPDATES',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1'
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const agreementStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_NO_UPDATES')).value

    expect(agreementStringifier.write).toHaveBeenCalledWith([
      '123456789',
      'AGREE_NO_UPDATES',
      'Woodland',
      'LIVE',
      '',
      '',
      ''
    ])
  })

  it('should handle individual file processing errors', async () => {
    const mockFiles = [{ Key: 'bad.json' }]
    mockS3Client.send.mockRejectedValue(new Error('S3 Error'))

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(new Error('S3 Error'), 'Failed to process individual file - bad.json')
  })

  it('should throw and cleanup on major error', async () => {
    const error = new Error('Major failure')
    fsPromises.mkdtemp.mockRejectedValueOnce(error)

    await expect(processRawEvents(mockS3Client, [], mockLogger, mockMetrics, mockDb)).rejects.toThrow('Major failure')
    expect(mockLogger.error).toHaveBeenCalledWith(error, 'Error generating CSV files')
    // rm not called because tempDir was never set
    expect(fsPromises.rm).not.toHaveBeenCalled()
  })

  it('should handle unknown event types gracefully', async () => {
    const mockFiles = [{ Key: 'unknown.json' }]
    mockS3Client.send.mockResolvedValueOnce({
      Body: {
        transformToString: vi.fn().mockResolvedValue(
          JSON.stringify({
            eventData: {
              eventType: 'UNKNOWN_EVENT'
            }
          })
        )
      }
    })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    expect(mockLogger.error).toHaveBeenCalledWith(
      new Error('Unknown event type: UNKNOWN_EVENT'),
      'Failed to process individual file - unknown.json'
    )
  })

  it('should cleanup tempDir successfully on error when tempDir was created', async () => {
    const pipelineError = new Error('Pipeline failure')
    vi.mocked(pipeline).mockRejectedValueOnce(pipelineError)
    fsPromises.rm.mockResolvedValueOnce()

    await expect(
      processRawEvents(mockS3Client, [{ Key: 'any.json' }], mockLogger, mockMetrics, mockDb)
    ).rejects.toThrow('Pipeline failure')
    expect(fsPromises.rm).toHaveBeenCalledWith('/tmp/reporting-data-123', { recursive: true, force: true })
    expect(mockLogger.info).toHaveBeenCalledWith(
      { tempDir: '/tmp/reporting-data-123' },
      'Cleaned up temporary directory after error'
    )
  })

  it('should handle error when rm fails during cleanup', async () => {
    const pipelineError = new Error('Pipeline failure')
    const rmError = new Error('RM failure')
    vi.mocked(pipeline).mockRejectedValueOnce(pipelineError)
    fsPromises.rm.mockRejectedValueOnce(rmError)

    await expect(
      processRawEvents(mockS3Client, [{ Key: 'any.json' }], mockLogger, mockMetrics, mockDb)
    ).rejects.toThrow('Pipeline failure')
    expect(mockLogger.error).toHaveBeenCalledWith(rmError, 'Failed to clean up temporary directory after error')
  })

  it('should buffer partial options rows and flush them only when complete or at the end', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]

    // 1. AGREEMENT_CREATED with missing option data
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_OPT_PARTIAL',
                agreementType: 'Woodland',
                agreementStatus: 'DRAFT',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2027-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: null, // missing
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: null // missing
                  }
                ]
              }
            })
          )
        }
      })
      // 2. AGREEMENT_STATUS_CHANGED with complete option data
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_OPT_PARTIAL',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10', // now present
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '500' // now present
                  }
                ]
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const optionDataStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_OPT_PARTIAL')).value

    // Should only be called ONCE with the complete data
    expect(optionDataStringifier.write).toHaveBeenCalledTimes(1)
    expect(optionDataStringifier.write).toHaveBeenCalledWith([
      'AGREE_OPT_PARTIAL',
      'PARCEL_1',
      '10',
      'OPT_1',
      '2026',
      '2026-01-11T10:00:00.000Z',
      '2027-01-11T10:00:00.000Z',
      '5',
      '500'
    ])
  })

  it('should flush partial options rows at the end if they remain incomplete', async () => {
    const mockFiles = [{ Key: 'event1.json' }]

    mockS3Client.send.mockResolvedValueOnce({
      Body: {
        transformToString: vi.fn().mockResolvedValue(
          JSON.stringify({
            eventData: {
              eventType: AGREEMENT_CREATED,
              sbi: '123456789',
              agreementId: 'AGREE_OPT_STILL_PARTIAL',
              agreementType: 'Woodland',
              agreementStatus: 'DRAFT',
              agreementStartDate: '2026-01-01T00:00:00.000Z',
              agreementEndDate: '2027-01-01T00:00:00.000Z',
              agreementValue: '1000',
              options: [
                {
                  parcelReference: 'PARCEL_1',
                  parcelSizeUnderAgreement: null, // missing
                  optionCode: 'OPT_1',
                  optionYear: '2026',
                  optionStartDate: '2026-01-11T10:00:00.000Z',
                  optionEndDate: '2027-01-11T10:00:00.000Z',
                  optionQuantity: '5',
                  optionValue: null // missing
                }
              ]
            }
          })
        )
      }
    })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const optionDataStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_OPT_STILL_PARTIAL')).value

    expect(optionDataStringifier.write).toHaveBeenCalledWith([
      'AGREE_OPT_STILL_PARTIAL',
      'PARCEL_1',
      '',
      'OPT_1',
      '2026',
      '2026-01-11T10:00:00.000Z',
      '2027-01-11T10:00:00.000Z',
      '5',
      ''
    ])
  })

  it('should continue to hold options rows if they remain incomplete after a status change', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]

    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                agreementId: 'AGREE_OPT_STAY_PARTIAL',
                options: [{ parcelReference: 'P1', parcelSizeUnderAgreement: null }]
              }
            })
          )
        }
      })
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_OPT_STAY_PARTIAL',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                options: [{ parcelReference: 'P1', parcelSizeUnderAgreement: null }]
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const optionDataStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_OPT_STAY_PARTIAL')).value

    // Should be called ONCE at the end
    expect(optionDataStringifier.write).toHaveBeenCalledTimes(1)
  })

  it('should NOT hold back options rows if only parcelReference or parcelSizeUnderAgreement are blank', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]

    // 1. AGREEMENT_CREATED with blank parcel fields
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_BLANK_PARCEL',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2027-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: '',
                    parcelSizeUnderAgreement: '',
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '500'
                  }
                ]
              }
            })
          )
        }
      })
      // 2. Another AGREEMENT_CREATED that is definitely complete
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '987654321',
                agreementId: 'AGREE_OTHER',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2027-01-01T00:00:00.000Z',
                agreementValue: '2000',
                options: [
                  {
                    parcelReference: 'P2',
                    parcelSizeUnderAgreement: '20',
                    optionCode: 'OPT_2',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '10',
                    optionValue: '1000'
                  }
                ]
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const optionDataStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_OTHER')).value

    const calls = optionDataStringifier.write.mock.calls
    expect(calls[0][0][0]).toBe('AGREE_BLANK_PARCEL')
    expect(calls[1][0][0]).toBe('AGREE_OTHER')
  })

  it('should STILL hold back options rows if other fields are blank', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]

    // 1. AGREEMENT_CREATED with blank optionValue
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_MISSING_VALUE',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2027-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'P1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '' // missing
                  }
                ]
              }
            })
          )
        }
      })
      // 2. Another AGREEMENT_CREATED that is definitely complete
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '987654321',
                agreementId: 'AGREE_OTHER',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2027-01-01T00:00:00.000Z',
                agreementValue: '2000',
                options: [
                  {
                    parcelReference: 'P2',
                    parcelSizeUnderAgreement: '20',
                    optionCode: 'OPT_2',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '10',
                    optionValue: '1000'
                  }
                ]
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const optionDataStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_OTHER')).value

    const calls = optionDataStringifier.write.mock.calls
    expect(calls[0][0][0]).toBe('AGREE_OTHER')
    expect(calls[1][0][0]).toBe('AGREE_MISSING_VALUE')
  })

  it('should only flush options rows for a single agreementId once, even if complete data arrives multiple times', async () => {
    const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }, { Key: 'event3.json' }]

    // 1. AGREEMENT_CREATED with missing option data
    mockS3Client.send
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_DUPE_TEST',
                agreementType: 'Woodland',
                agreementStatus: 'DRAFT',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2027-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: null,
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: null
                  }
                ]
              }
            })
          )
        }
      })
      // 2. AGREEMENT_STATUS_CHANGED with complete option data
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_DUPE_TEST',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '500'
                  }
                ]
              }
            })
          )
        }
      })
      // 3. Subsequent AGREEMENT_STATUS_CHANGED with same complete option data
      .mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_DUPE_TEST',
                agreementStatus: 'LIVE',
                statusDate: '2026-03-01T00:00:00.000Z',
                userId: 'user1',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-11T10:00:00.000Z',
                    optionEndDate: '2027-01-11T10:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '500'
                  }
                ]
              }
            })
          )
        }
      })

    await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

    const optionDataStringifier = vi
      .mocked(stringify)
      .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_DUPE_TEST')).value

    // CRITICAL: Should only be called ONCE for the agreement, despite multiple complete events
    expect(optionDataStringifier.write).toHaveBeenCalledTimes(1)
  })

  describe('autopopulating option year and metrics recording', () => {
    it('should autopopulate optionYear and record metric when optionYear is missing and start and end dates are present in AGREEMENT_CREATED event', async () => {
      const mockFiles = [{ Key: 'event1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_AUTO_YEAR',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2028-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionStartDate: '2026-01-01T00:00:00.000Z',
                    optionEndDate: '2029-01-01T00:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '100'
                  }
                ]
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const optionDataStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_AUTO_YEAR')).value

      expect(optionDataStringifier.write).toHaveBeenCalledWith([
        'AGREE_AUTO_YEAR',
        'PARCEL_1',
        '10',
        'OPT_1',
        3,
        '2026-01-01T00:00:00.000Z',
        '2029-01-01T00:00:00.000Z',
        '5',
        '100'
      ])
      expect(mockMetrics.counter).toHaveBeenCalledWith('auto-populated-option-year')
      expect(mockMetrics.counter).toHaveBeenCalledTimes(1)
    })

    it('should autopopulate optionYear and record metric when optionYear is missing and start and end dates are present in AGREEMENT_STATUS_CHANGED event', async () => {
      const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
      mockS3Client.send
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_CREATED,
                  sbi: '123456789',
                  agreementId: 'AGREE_STATUS_AUTO_YEAR',
                  agreementType: 'Woodland',
                  agreementStatus: 'DRAFT',
                  agreementStartDate: '2026-01-01T00:00:00.000Z',
                  agreementEndDate: '2028-01-01T00:00:00.000Z',
                  agreementValue: '1000',
                  options: [
                    {
                      parcelReference: 'PARCEL_1',
                      parcelSizeUnderAgreement: null,
                      optionCode: 'OPT_1',
                      optionStartDate: '2026-01-01T00:00:00.000Z',
                      optionEndDate: '2027-01-01T00:00:00.000Z',
                      optionQuantity: '5',
                      optionValue: null
                    }
                  ]
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_STATUS_CHANGED,
                  agreementId: 'AGREE_STATUS_AUTO_YEAR',
                  agreementStatus: 'LIVE',
                  statusDate: '2026-02-01T00:00:00.000Z',
                  userId: 'user1',
                  options: [
                    {
                      parcelReference: 'PARCEL_1',
                      parcelSizeUnderAgreement: '10',
                      optionCode: 'OPT_1',
                      optionStartDate: '2026-01-01T00:00:00.000Z',
                      optionEndDate: '2027-01-01T00:00:00.000Z',
                      optionQuantity: '5',
                      optionValue: '200'
                    }
                  ]
                }
              })
            )
          }
        })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const optionDataStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_STATUS_AUTO_YEAR')).value

      expect(optionDataStringifier.write).toHaveBeenCalledWith([
        'AGREE_STATUS_AUTO_YEAR',
        'PARCEL_1',
        '10',
        'OPT_1',
        1,
        '2026-01-01T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '5',
        '200'
      ])
      expect(mockMetrics.counter).toHaveBeenCalledWith('auto-populated-option-year')
    })

    it('should NOT autopopulate optionYear or record metric if optionYear is already provided', async () => {
      const mockFiles = [{ Key: 'event1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_EXISTING_YEAR',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2028-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionYear: '2026',
                    optionStartDate: '2026-01-01T00:00:00.000Z',
                    optionEndDate: '2027-01-01T00:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '100'
                  }
                ]
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const optionDataStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_EXISTING_YEAR')).value

      expect(optionDataStringifier.write).toHaveBeenCalledWith([
        'AGREE_EXISTING_YEAR',
        'PARCEL_1',
        '10',
        'OPT_1',
        '2026',
        '2026-01-01T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '5',
        '100'
      ])
      expect(mockMetrics.counter).not.toHaveBeenCalled()
    })

    it('should NOT autopopulate optionYear or record metric if optionStartDate is missing', async () => {
      const mockFiles = [{ Key: 'event1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_NO_START',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2028-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionEndDate: '2027-01-01T00:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '100'
                  }
                ]
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const optionDataStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_NO_START')).value

      expect(optionDataStringifier.write).toHaveBeenCalledWith([
        'AGREE_NO_START',
        'PARCEL_1',
        '10',
        'OPT_1',
        '',
        '',
        '2027-01-01T00:00:00.000Z',
        '5',
        '100'
      ])
      expect(mockMetrics.counter).not.toHaveBeenCalled()
    })

    it('should NOT autopopulate optionYear or record metric if optionEndDate is missing', async () => {
      const mockFiles = [{ Key: 'event1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_NO_END',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2028-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionStartDate: '2026-01-01T00:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '100'
                  }
                ]
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const optionDataStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_NO_END')).value

      expect(optionDataStringifier.write).toHaveBeenCalledWith([
        'AGREE_NO_END',
        'PARCEL_1',
        '10',
        'OPT_1',
        '',
        '2026-01-01T00:00:00.000Z',
        '',
        '5',
        '100'
      ])
      expect(mockMetrics.counter).not.toHaveBeenCalled()
    })

    it('should record multiple metrics when multiple options are autopopulated', async () => {
      const mockFiles = [{ Key: 'event1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_MULTI_OPT',
                agreementType: 'Woodland',
                agreementStatus: 'LIVE',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2028-01-01T00:00:00.000Z',
                agreementValue: '1000',
                options: [
                  {
                    parcelReference: 'PARCEL_1',
                    parcelSizeUnderAgreement: '10',
                    optionCode: 'OPT_1',
                    optionStartDate: '2026-01-01T00:00:00.000Z',
                    optionEndDate: '2027-01-01T00:00:00.000Z',
                    optionQuantity: '5',
                    optionValue: '100'
                  },
                  {
                    parcelReference: 'PARCEL_2',
                    parcelSizeUnderAgreement: '20',
                    optionCode: 'OPT_2',
                    optionStartDate: '2026-01-01T00:00:00.000Z',
                    optionEndDate: '2028-01-01T00:00:00.000Z',
                    optionQuantity: '10',
                    optionValue: '200'
                  }
                ]
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      expect(mockMetrics.counter).toHaveBeenCalledTimes(2)
      expect(mockMetrics.counter).toHaveBeenCalledWith('auto-populated-option-year')
    })
  })

  describe('holding back agreement rows and ensuring most recent status', () => {
    it('should hold back agreement rows until all events are processed and output the latest status after multiple status changes', async () => {
      const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }, { Key: 'event3.json' }]
      mockS3Client.send
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_CREATED,
                  sbi: '123456789',
                  agreementId: 'AGREE_MULTI_STATUS',
                  agreementType: 'Woodland',
                  agreementStatus: 'DRAFT',
                  agreementStartDate: '2026-01-01T00:00:00.000Z',
                  agreementEndDate: '2027-01-01T00:00:00.000Z',
                  agreementValue: '1000'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_STATUS_CHANGED,
                  agreementId: 'AGREE_MULTI_STATUS',
                  agreementStatus: 'LIVE',
                  statusDate: '2026-02-01T00:00:00.000Z',
                  userId: 'user1'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_STATUS_CHANGED,
                  agreementId: 'AGREE_MULTI_STATUS',
                  agreementStatus: 'TERMINATED',
                  statusDate: '2026-03-01T00:00:00.000Z',
                  userId: 'user2'
                }
              })
            )
          }
        })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const agreementStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_MULTI_STATUS')).value

      expect(agreementStringifier.write).toHaveBeenCalledTimes(1)
      expect(agreementStringifier.write).toHaveBeenCalledWith([
        '123456789',
        'AGREE_MULTI_STATUS',
        'Woodland',
        'TERMINATED',
        '2026-01-01T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '1000'
      ])
    })

    it('should output agreement row with original status if no status change events occur', async () => {
      const mockFiles = [{ Key: 'event1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_CREATED,
                sbi: '123456789',
                agreementId: 'AGREE_NO_STATUS_CHANGE',
                agreementType: 'Woodland',
                agreementStatus: 'IN_REVIEW',
                agreementStartDate: '2026-01-01T00:00:00.000Z',
                agreementEndDate: '2027-01-01T00:00:00.000Z',
                agreementValue: '2500'
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const agreementStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_NO_STATUS_CHANGE')).value

      expect(agreementStringifier.write).toHaveBeenCalledWith([
        '123456789',
        'AGREE_NO_STATUS_CHANGE',
        'Woodland',
        'IN_REVIEW',
        '2026-01-01T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '2500'
      ])
    })

    it('should handle AGREEMENT_STATUS_CHANGED when agreementStatus is missing on status change event without modifying agreement status', async () => {
      const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }]
      mockS3Client.send
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_CREATED,
                  sbi: '123456789',
                  agreementId: 'AGREE_STATUS_MISSING',
                  agreementType: 'Woodland',
                  agreementStatus: 'LIVE',
                  agreementStartDate: '2026-01-01T00:00:00.000Z',
                  agreementEndDate: '2027-01-01T00:00:00.000Z',
                  agreementValue: '1000'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_STATUS_CHANGED,
                  agreementId: 'AGREE_STATUS_MISSING',
                  statusDate: '2026-02-01T00:00:00.000Z',
                  userId: 'user1',
                  agreementValue: '999'
                }
              })
            )
          }
        })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const agreementStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_STATUS_MISSING')).value

      expect(agreementStringifier.write).toHaveBeenCalledWith([
        '123456789',
        'AGREE_STATUS_MISSING',
        'Woodland',
        'LIVE',
        '2026-01-01T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '999'
      ])
    })

    it('should handle AGREEMENT_STATUS_CHANGED for an unknown agreementId gracefully', async () => {
      const mockFiles = [{ Key: 'event1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: AGREEMENT_STATUS_CHANGED,
                agreementId: 'AGREE_UNKNOWN_ID',
                agreementStatus: 'LIVE',
                statusDate: '2026-02-01T00:00:00.000Z',
                userId: 'user1'
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const transactionalStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][0] === 'AGREE_UNKNOWN_ID')).value

      expect(transactionalStringifier.write).toHaveBeenCalledWith([
        'AGREE_UNKNOWN_ID',
        'LIVE',
        '2026-02-01T00:00:00.000Z',
        'user1'
      ])
    })

    it('should hold back multiple agreements and output all of them with their latest statuses', async () => {
      const mockFiles = [{ Key: 'event1.json' }, { Key: 'event2.json' }, { Key: 'event3.json' }, { Key: 'event4.json' }]
      mockS3Client.send
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_CREATED,
                  sbi: '111111111',
                  agreementId: 'AGREE_A',
                  agreementType: 'Woodland',
                  agreementStatus: 'DRAFT',
                  agreementStartDate: '2026-01-01T00:00:00.000Z',
                  agreementEndDate: '2027-01-01T00:00:00.000Z',
                  agreementValue: '1000'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_CREATED,
                  sbi: '222222222',
                  agreementId: 'AGREE_B',
                  agreementType: 'Woodland',
                  agreementStatus: 'ON_HOLD',
                  agreementStartDate: '2026-02-01T00:00:00.000Z',
                  agreementEndDate: '2027-02-01T00:00:00.000Z',
                  agreementValue: '2000'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_STATUS_CHANGED,
                  agreementId: 'AGREE_A',
                  agreementStatus: 'LIVE',
                  statusDate: '2026-03-01T00:00:00.000Z',
                  userId: 'user1'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_STATUS_CHANGED,
                  agreementId: 'AGREE_B',
                  agreementStatus: 'REJECTED',
                  statusDate: '2026-03-05T00:00:00.000Z',
                  userId: 'user2'
                }
              })
            )
          }
        })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const agreementStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_A')).value

      expect(agreementStringifier.write).toHaveBeenCalledWith([
        '111111111',
        'AGREE_A',
        'Woodland',
        'LIVE',
        '2026-01-01T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '1000'
      ])
      expect(agreementStringifier.write).toHaveBeenCalledWith([
        '222222222',
        'AGREE_B',
        'Woodland',
        'REJECTED',
        '2026-02-01T00:00:00.000Z',
        '2027-02-01T00:00:00.000Z',
        '2000'
      ])
    })

    it('should process CLAIM_SUBMITTED event and write to claims and transactional CSV files', async () => {
      const mockFiles = [{ Key: 'claim1.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: CLAIM_SUBMITTED,
                sbi: '123456789',
                agreementId: 'AGREE_123',
                claimId: 'CLAIM_456',
                claimStatus: 'SUBMITTED',
                claimReceiptDate: '2026-03-01T12:00:00.000Z',
                statusDate: '2026-03-01T12:00:00.000Z',
                userId: 'user_claim_1',
                claimValue: 1500.5
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const claimsStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.length === 7 && call[0].columns.includes('Claim_ID'))
      const claimsStringifier = vi.mocked(stringify).mock.results[claimsStringifierIndex].value

      expect(claimsStringifier.write).toHaveBeenCalledTimes(1)
      expect(claimsStringifier.write).toHaveBeenCalledWith([
        '123456789',
        'AGREE_123',
        'CLAIM_456',
        'SUBMITTED',
        '2026-03-01T12:00:00.000Z',
        '',
        1500.5
      ])

      const transactionalStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Reference'))
      const transactionalStringifier = vi.mocked(stringify).mock.results[transactionalStringifierIndex].value

      expect(transactionalStringifier.write).toHaveBeenCalledTimes(1)
      expect(transactionalStringifier.write).toHaveBeenCalledWith([
        'CLAIM_456',
        'SUBMITTED',
        '2026-03-01T12:00:00.000Z',
        'user_claim_1'
      ])

      const agreementsStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Agreement_Type'))
      const agreementsStringifier = vi.mocked(stringify).mock.results[agreementsStringifierIndex].value
      expect(agreementsStringifier.write).not.toHaveBeenCalled()

      const parcelsStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.length === 2 && call[0].columns.includes('Parcel_reference'))
      const parcelsStringifier = vi.mocked(stringify).mock.results[parcelsStringifierIndex].value
      expect(parcelsStringifier.write).not.toHaveBeenCalled()

      const optionsStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Option_code'))
      const optionsStringifier = vi.mocked(stringify).mock.results[optionsStringifierIndex].value
      expect(optionsStringifier.write).not.toHaveBeenCalled()

      expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', CLAIM_SUBMITTED, {
        reference: 'agreementId: AGREE_123, claimId: CLAIM_456'
      })
    })

    it('should process CLAIM_SUBMITTED event when userId is omitted and write empty string to transactional CSV', async () => {
      const mockFiles = [{ Key: 'claim_no_user.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: CLAIM_SUBMITTED,
                sbi: '123456789',
                agreementId: 'AGREE_123',
                claimId: 'CLAIM_NO_USER',
                claimStatus: 'SUBMITTED',
                claimReceiptDate: '2026-03-01T12:00:00.000Z',
                statusDate: '2026-03-01T12:00:00.000Z',
                claimValue: 1000
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const transactionalStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Reference'))
      const transactionalStringifier = vi.mocked(stringify).mock.results[transactionalStringifierIndex].value

      expect(transactionalStringifier.write).toHaveBeenCalledWith([
        'CLAIM_NO_USER',
        'SUBMITTED',
        '2026-03-01T12:00:00.000Z',
        ''
      ])
    })

    it('should process CLAIM_SUBMITTED event with claimPaidDate provided', async () => {
      const mockFiles = [{ Key: 'claim2.json' }]
      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(
            JSON.stringify({
              eventData: {
                eventType: CLAIM_SUBMITTED,
                sbi: '987654321',
                agreementId: 'AGREE_999',
                claimId: 'CLAIM_789',
                claimStatus: 'PAID',
                claimReceiptDate: '2026-03-01T12:00:00.000Z',
                claimPaidDate: '2026-03-15T09:30:00.000Z',
                claimValue: 2500
              }
            })
          )
        }
      })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const claimsStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.length === 7 && call[0].columns.includes('Claim_ID'))
      const claimsStringifier = vi.mocked(stringify).mock.results[claimsStringifierIndex].value

      expect(claimsStringifier.write).toHaveBeenCalledWith([
        '987654321',
        'AGREE_999',
        'CLAIM_789',
        'PAID',
        '2026-03-01T12:00:00.000Z',
        '2026-03-15T09:30:00.000Z',
        2500
      ])

      const transactionalStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Reference'))
      const transactionalStringifier = vi.mocked(stringify).mock.results[transactionalStringifierIndex].value

      expect(transactionalStringifier.write).toHaveBeenCalledWith(['CLAIM_789', 'PAID', '2026-03-01T12:00:00.000Z', ''])
    })

    it('should process mixed events including CLAIM_SUBMITTED', async () => {
      const mockFiles = [{ Key: 'agreement1.json' }, { Key: 'status1.json' }, { Key: 'claim1.json' }]
      mockS3Client.send
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_CREATED,
                  sbi: '111111111',
                  agreementId: 'AGREE_MIXED',
                  agreementType: 'Woodland',
                  agreementStatus: 'DRAFT',
                  agreementStartDate: '2026-01-01T00:00:00.000Z',
                  agreementEndDate: '2027-01-01T00:00:00.000Z',
                  agreementValue: '1000'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: AGREEMENT_STATUS_CHANGED,
                  agreementId: 'AGREE_MIXED',
                  agreementStatus: 'LIVE',
                  statusDate: '2026-01-15T00:00:00.000Z',
                  userId: 'user1'
                }
              })
            )
          }
        })
        .mockResolvedValueOnce({
          Body: {
            transformToString: vi.fn().mockResolvedValue(
              JSON.stringify({
                eventData: {
                  eventType: CLAIM_SUBMITTED,
                  sbi: '111111111',
                  agreementId: 'AGREE_MIXED',
                  claimId: 'CLAIM_MIXED_1',
                  claimStatus: 'SUBMITTED',
                  claimReceiptDate: '2026-02-01T00:00:00.000Z',
                  claimValue: '500'
                }
              })
            )
          }
        })

      await processRawEvents(mockS3Client, mockFiles, mockLogger, mockMetrics, mockDb)

      const claimsStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.length === 7 && call[0].columns.includes('Claim_ID'))
      const claimsStringifier = vi.mocked(stringify).mock.results[claimsStringifierIndex].value

      expect(claimsStringifier.write).toHaveBeenCalledWith([
        '111111111',
        'AGREE_MIXED',
        'CLAIM_MIXED_1',
        'SUBMITTED',
        '2026-02-01T00:00:00.000Z',
        '',
        '500'
      ])

      const agreementStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][1] === 'AGREE_MIXED')).value
      expect(agreementStringifier.write).toHaveBeenCalledWith([
        '111111111',
        'AGREE_MIXED',
        'Woodland',
        'LIVE',
        '2026-01-01T00:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
        '1000'
      ])

      const transactionalStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Reference'))
      const transactionalStringifier = vi.mocked(stringify).mock.results[transactionalStringifierIndex].value

      expect(transactionalStringifier.write).toHaveBeenCalledWith([
        'AGREE_MIXED',
        'LIVE',
        '2026-01-15T00:00:00.000Z',
        'user1'
      ])
      expect(transactionalStringifier.write).toHaveBeenCalledWith([
        'CLAIM_MIXED_1',
        'SUBMITTED',
        '2026-02-01T00:00:00.000Z',
        ''
      ])

      expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', CLAIM_SUBMITTED, {
        reference: 'agreementId: AGREE_MIXED, claimId: CLAIM_MIXED_1'
      })
    })
  })

  describe('APPLICATION_STATUS_CHANGED', () => {
    it('should process water-management application status change and write to transactional CSV', async () => {
      const event = {
        eventData: {
          eventType: APPLICATION_STATUS_CHANGED,
          applicationType: 'water-management',
          applicationId: 'wmg-123',
          applicationStatus: 'SUBMITTED',
          statusDate: '2026-11-26T10:00:00Z',
          userId: 'user-wm'
        }
      }

      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(JSON.stringify(event))
        }
      })

      await processRawEvents(mockS3Client, [{ Key: 'wm-status.json' }], mockLogger, mockMetrics, mockDb)

      const transactionalStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Reference'))
      const transactionalStringifier = vi.mocked(stringify).mock.results[transactionalStringifierIndex].value

      expect(transactionalStringifier.write).toHaveBeenCalledWith([
        'wmg-123',
        'SUBMITTED',
        '2026-11-26T10:00:00Z',
        'user-wm'
      ])

      expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', APPLICATION_STATUS_CHANGED, {
        reference: 'applicationId: wmg-123, status: SUBMITTED, type: water-management'
      })
    })

    it('should track other application status change events but NOT write them to transactional CSV', async () => {
      const event = {
        eventData: {
          eventType: APPLICATION_STATUS_CHANGED,
          applicationType: 'sfi',
          applicationId: 'sfi-123',
          applicationStatus: 'SUBMITTED',
          statusDate: '2026-11-26T10:00:00Z',
          userId: 'user-sfi'
        }
      }

      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(JSON.stringify(event))
        }
      })

      await processRawEvents(mockS3Client, [{ Key: 'sfi-status.json' }], mockLogger, mockMetrics, mockDb)

      const transactionalStringifierIndex = vi
        .mocked(stringify)
        .mock.calls.findIndex((call) => call[0].columns.includes('Reference'))
      const transactionalStringifier = vi.mocked(stringify).mock.results[transactionalStringifierIndex].value

      // Should NOT have been called with the sfi event data
      // Note: transactionalStringifier might have been called by previous tests if we didn't clear mocks
      // but beforeEach clears all mocks.
      expect(transactionalStringifier.write).not.toHaveBeenCalled()

      expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', APPLICATION_STATUS_CHANGED, {
        reference: 'applicationId: sfi-123, status: SUBMITTED, type: sfi'
      })
    })
  })

  describe('APPLICATION_CREATED', () => {
    it('should process water-management application events and write to CSV', async () => {
      const waterManagementEvent = {
        eventData: {
          eventType: APPLICATION_CREATED,
          applicationType: 'water-management',
          sbi: '800000002',
          crn: '9000000005',
          applicationId: 'wmg-6bd-ct2',
          applicationReceiptDate: '2026-11-24T16:40:49.270Z',
          applicantName: 'Matilda Test-Stanhope',
          applicationPayload: {
            projectLocatedDescription: 'BB7, Ribble Valley',
            itemsPlanningToInstall: ['RESERVOIR'],
            reservoirItems: [
              {
                reservoirItemWhatTypeOfReservoir: 'clay',
                reservoirItemHowMuchWater: 62000
              }
            ],
            applicant: {
              business: {
                name: 'Test Bracken Edge Farm',
                address: {
                  postalCode: 'ZZ20 1ZZ'
                }
              }
            },
            totalScore: 50,
            scarcityScore: 25,
            sectorScore: 20,
            collaborationScore: 0,
            planningAbstractionScore: 5,
            estimatedMaxGrant: 82800
          }
        }
      }

      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(JSON.stringify(waterManagementEvent))
        }
      })

      await processRawEvents(mockS3Client, [{ Key: 'wm.json' }], mockLogger, mockMetrics, mockDb)

      const wmStringifier = vi
        .mocked(stringify)
        .mock.results.find((r) => r.value.write.mock.calls.some((c) => c[0][2] === '800000002')).value

      expect(wmStringifier.write).toHaveBeenCalled()
      const row = wmStringifier.write.mock.calls[0][0]
      expect(row[0]).toBe('wmg-6bd-ct2')
      expect(row[2]).toBe('800000002')
      expect(row.length).toBe(WATER_MANAGEMENT_COLUMNS.length)

      expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', APPLICATION_CREATED, {
        reference: 'applicationId: wmg-6bd-ct2, type: water-management'
      })
    })

    it('should track other application events but not write them to water-management CSV', async () => {
      const sfiEvent = {
        eventData: {
          eventType: APPLICATION_CREATED,
          applicationType: 'frps-private-beta',
          applicationId: 'sfi-123'
        }
      }

      mockS3Client.send.mockResolvedValueOnce({
        Body: {
          transformToString: vi.fn().mockResolvedValue(JSON.stringify(sfiEvent))
        }
      })

      await processRawEvents(mockS3Client, [{ Key: 'sfi.json' }], mockLogger, mockMetrics, mockDb)

      // Get the water-management applications stringifier (6th call, index 5)
      const wmStringifier = vi.mocked(stringify).mock.results[5].value
      expect(wmStringifier.write).not.toHaveBeenCalled()

      expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', APPLICATION_CREATED, {
        reference: 'applicationId: sfi-123, type: frps-private-beta'
      })
    })
  })

  describe('UNSUBMITTED_APPLICATIONS', () => {
    it('should join the batches of a snapshot and write them to the unsubmitted-applications CSV', async () => {
      const batch = (batchNumber, applicationId) => ({
        datetime: '2026-12-15T00:00:03.120Z',
        eventData: {
          eventType: UNSUBMITTED_APPLICATIONS,
          snapshotId: 'snapshot-1',
          batchNumber,
          batchCount: 2,
          applications: [
            {
              applicationType: 'woodland',
              applicationId,
              sbi: '106284736',
              grantVersion: '1.2.0',
              createdAt: '2026-11-02T09:14:22.000Z',
              lastModifiedAt: '2026-12-13T16:40:05.000Z'
            }
          ]
        }
      })

      for (const event of [batch(1, 'ABC-123'), batch(2, 'DEF-456')]) {
        mockS3Client.send.mockResolvedValueOnce({
          Body: { transformToString: vi.fn().mockResolvedValue(JSON.stringify(event)) }
        })
      }

      await processRawEvents(
        mockS3Client,
        [{ Key: 'batch1.json' }, { Key: 'batch2.json' }],
        mockLogger,
        mockMetrics,
        mockDb
      )

      // Get the unsubmitted-applications stringifier (7th call, index 6)
      const unsubmittedStringifier = vi.mocked(stringify).mock.results[6].value
      expect(unsubmittedStringifier.write.mock.calls.map(([row]) => row)).toEqual([
        ['ABC-123', 'woodland', '106284736', '1.2.0', '2026-11-02T09:14:22.000Z', '2026-12-13T16:40:05.000Z'],
        ['DEF-456', 'woodland', '106284736', '1.2.0', '2026-11-02T09:14:22.000Z', '2026-12-13T16:40:05.000Z']
      ])

      expect(trackEvent).toHaveBeenCalledTimes(1)
      expect(trackEvent).toHaveBeenCalledWith(mockLogger, 'event-processed', UNSUBMITTED_APPLICATIONS, {
        reference: 'applications: 2'
      })
    })
  })

  describe('customProcessors', () => {
    const customProcessors = [
      {
        name: 'water-management-applications',
        eventType: APPLICATION_CREATED,
        eventFilterField: 'applicationType',
        eventFilterValues: ['water-management'],
        columnDefinitions: [
          {
            target: 'ApplicationId',
            source: 'applicationId'
          },
          {
            target: 'ReceiptDate',
            source: 'applicationReceiptDate',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'SBI',
            source: 'sbi',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'BusinessName',
            source: 'name',
            transform: 'handleBusinessNameColumn'
          },
          {
            target: 'ApplicantFullName',
            source: 'applicantName',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'CRN',
            source: 'crn',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'businessDetailsUpToDate',
            source: 'businessDetailsUpToDate',
            transform: 'handleOtherColumns'
          },
          {
            target: 'yourLegalStatus',
            source: 'yourLegalStatus',
            transform: 'handleOtherColumns'
          },
          {
            target: 'companyNumber',
            source: 'companyNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'charityNumber',
            source: 'charityNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'sectorsIrrigated',
            source: 'sectorsIrrigated',
            transform: 'handleOtherColumns'
          },
          {
            target: 'projectLocated__easting',
            source: 'projectLocated__easting',
            transform: 'handleOtherColumns'
          },
          {
            target: 'projectLocated__northing',
            source: 'projectLocated__northing',
            transform: 'handleOtherColumns'
          },
          {
            target: 'projectLocatedDescription',
            source: 'projectLocatedDescription',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmCorrectLocationSelected',
            source: 'confirmCorrectLocationSelected',
            transform: 'handleOtherColumns'
          },
          {
            target: 'workStartedYet',
            source: 'workStartedYet',
            transform: 'handleOtherColumns'
          },
          {
            target: 'eligibleOrganisation',
            source: 'eligibleOrganisation',
            transform: 'handleOtherColumns'
          },
          {
            target: 'organisationType',
            source: 'organisationType',
            transform: 'handleOtherColumns'
          },
          {
            target: 'businessesUsingWater',
            source: 'businessesUsingWater',
            transform: 'handleOtherColumns'
          },
          {
            target: 'whereWaterWillComeFrom',
            source: 'whereWaterWillComeFrom',
            transform: 'handleOtherColumns'
          },
          {
            target: 'havePlanningPermission',
            source: 'havePlanningPermission',
            transform: 'handleOtherColumns'
          },
          {
            target: 'planningPermissionReferenceNumber',
            source: 'planningPermissionReferenceNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmWillGetPlanningPermission',
            source: 'confirmWillGetPlanningPermission',
            transform: 'handleOtherColumns'
          },
          {
            target: 'haveAbstractionLicence',
            source: 'haveAbstractionLicence',
            transform: 'handleOtherColumns'
          },
          {
            target: 'abstractionLicenceConsentNumber',
            source: 'abstractionLicenceConsentNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmWillGetAbstractionLicence',
            source: 'confirmWillGetAbstractionLicence',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmWantToContinueOnScorePage',
            source: 'confirmWantToContinueOnScorePage',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmConsultedWithTenants',
            source: 'confirmConsultedWithTenants',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmHaveTenancyAgreement',
            source: 'confirmHaveTenancyAgreement',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmHaveAgreements',
            source: 'confirmHaveAgreements',
            transform: 'handleOtherColumns'
          },
          {
            target: 'expectedProjectStartDate__month',
            source: 'expectedProjectStartDate__month',
            transform: 'handleOtherColumns'
          },
          {
            target: 'expectedProjectStartDate__year',
            source: 'expectedProjectStartDate__year',
            transform: 'handleOtherColumns'
          },
          {
            target: 'itemsPlanningToInstall',
            source: 'itemsPlanningToInstall',
            transform: 'handleOtherColumns'
          },
          {
            target: 'moreThanOneReservoir',
            source: 'moreThanOneReservoir',
            transform: 'handleOtherColumns'
          },
          {
            target: 'understandNoGuaranteedSuccessOnEstimatedCostPage',
            source: 'understandNoGuaranteedSuccessOnEstimatedCostPage',
            transform: 'handleOtherColumns'
          },
          {
            target: 'acceptTermsAndConditionsOnSubmitApplicationPage',
            source: 'acceptTermsAndConditionsOnSubmitApplicationPage',
            transform: 'handleOtherColumns'
          },
          {
            target: 'detailsConfirmedAt',
            source: 'detailsConfirmedAt',
            transform: 'handleOtherColumns'
          },
          {
            target: 'totalScore',
            source: 'totalScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'sectorScore',
            source: 'sectorScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'scarcityScore',
            source: 'scarcityScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'collaborationScore',
            source: 'collaborationScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'planningAbstractionScore',
            source: 'planningAbstractionScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Name',
            source: 'reservoir1Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Type',
            source: 'reservoir1Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Size',
            source: 'reservoir1Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1HighCostPerUnit',
            source: 'reservoir1HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1LowCostPerUnit',
            source: 'reservoir1LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Cost',
            source: 'reservoir1Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Name',
            source: 'reservoir2Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Type',
            source: 'reservoir2Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Size',
            source: 'reservoir2Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2HighCostPerUnit',
            source: 'reservoir2HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2LowCostPerUnit',
            source: 'reservoir2LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Cost',
            source: 'reservoir2Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Name',
            source: 'reservoir3Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Type',
            source: 'reservoir3Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Size',
            source: 'reservoir3Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3HighCostPerUnit',
            source: 'reservoir3HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3LowCostPerUnit',
            source: 'reservoir3LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Cost',
            source: 'reservoir3Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Name',
            source: 'reservoir4Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Type',
            source: 'reservoir4Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Size',
            source: 'reservoir4Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4HighCostPerUnit',
            source: 'reservoir4HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4LowCostPerUnit',
            source: 'reservoir4LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Cost',
            source: 'reservoir4Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Name',
            source: 'reservoir5Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Type',
            source: 'reservoir5Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Size',
            source: 'reservoir5Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5HighCostPerUnit',
            source: 'reservoir5HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5LowCostPerUnit',
            source: 'reservoir5LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Cost',
            source: 'reservoir5Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoirCost',
            source: 'reservoirCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterStorageCapacity',
            source: 'waterStorageCapacity',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterDistributionLength',
            source: 'waterDistributionLength',
            transform: 'handleOtherColumns'
          },
          {
            target: 'distNetworkCostPerUnit',
            source: 'distNetworkCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterDistributionNetworkCost',
            source: 'waterDistributionNetworkCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'tanksCostPerUnit',
            source: 'tanksCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterTanksCost',
            source: 'waterTanksCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'totalEstimatedCost',
            source: 'totalEstimatedCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'estimatedMaxGrantBeforeReduction',
            source: 'estimatedMaxGrantBeforeReduction',
            transform: 'handleOtherColumns'
          },
          {
            target: 'estimatedMaxGrant',
            source: 'estimatedMaxGrant',
            transform: 'handleOtherColumns'
          },
          {
            target: 'minGrantReached',
            source: 'minGrantReached',
            transform: 'handleOtherColumns'
          },
          {
            target: 'maxGrantReached',
            source: 'maxGrantReached',
            transform: 'handleOtherColumns'
          },
          {
            target: 'guidanceRead',
            source: 'guidanceRead',
            transform: 'handleOtherColumns'
          },
          {
            target: 'applicationConfirmation',
            source: 'applicationConfirmation',
            transform: 'handleOtherColumns'
          }
        ]
      }
    ]

    it('should process custom processors and write to custom CSV files', async () => {
      repo.getAllReportingProcessors.mockResolvedValue(customProcessors)
      const eventData = {
        eventType: APPLICATION_CREATED,
        applicationType: 'water-management',
        applicationId: 'water-456',
        applicationReceiptDate: '2026-12-18T12:00:00.000Z',
        sbi: 'sbi',
        applicantName: 'applicantName',
        crn: 'crn',
        applicationPayload: {
          applicant: {
            business: {
              name: 'name'
            }
          },
          businessDetailsUpToDate: 'Yes',
          yourLegalStatus: 'Limited Company',
          companyNumber: '12345678',
          charityNumber: '87654321',
          sectorsIrrigated: ['Agriculture'],
          projectLocated__easting: '123456',
          projectLocated__northing: '654321',
          projectLocatedDescription: 'A field',
          confirmCorrectLocationSelected: 'Yes',
          workStartedYet: 'No',
          eligibleOrganisation: 'Yes',
          organisationType: 'Farm',
          businessesUsingWater: 'One',
          whereWaterWillComeFrom: 'River',
          havePlanningPermission: 'Yes',
          planningPermissionReferenceNumber: 'PLAN-123',
          confirmWillGetPlanningPermission: 'Yes',
          haveAbstractionLicence: 'Yes',
          abstractionLicenceConsentNumber: 'ABS-123',
          confirmWillGetAbstractionLicence: 'Yes',
          confirmWantToContinueOnScorePage: 'Yes',
          confirmConsultedWithTenants: 'Yes',
          confirmHaveTenancyAgreement: 'Yes',
          confirmHaveAgreements: 'Yes',
          expectedProjectStartDate__month: '03',
          expectedProjectStartDate__year: '2027',
          itemsPlanningToInstall: ['Pump', 'Pipe'],
          moreThanOneReservoir: 'No',
          understandNoGuaranteedSuccessOnEstimatedCostPage: 'Yes',
          acceptTermsAndConditionsOnSubmitApplicationPage: 'Yes',
          detailsConfirmedAt: '2026-12-18T12:00:00.000Z',
          totalScore: '100',
          sectorScore: '20',
          scarcityScore: '30',
          collaborationScore: '25',
          planningAbstractionScore: '25',
          reservoirs: [
            {
              name: 'Res 1',
              type: 'Concrete',
              size: '1000',
              reservoirHighCostPerUnit: '10',
              reservoirLowCostPerUnit: '5',
              cost: '7500'
            },
            {
              name: 'Res 2',
              type: 'Earth',
              size: '2000',
              reservoirHighCostPerUnit: '8',
              reservoirLowCostPerUnit: '4',
              cost: '15000'
            },
            {
              name: 'Res 3',
              type: 'Plastic',
              size: '500',
              reservoirHighCostPerUnit: '12',
              reservoirLowCostPerUnit: '6',
              cost: '5000'
            },
            {
              name: 'Res 4',
              type: 'Steel',
              size: '1500',
              reservoirHighCostPerUnit: '15',
              reservoirLowCostPerUnit: '7',
              cost: '20000'
            }
          ],
          reservoirCost: '7500',
          waterStorageCapacity: '1000',
          waterDistributionLength: '500',
          distNetworkCostPerUnit: '2',
          waterDistributionNetworkCost: '1000',
          tanksCostPerUnit: '5',
          waterTanksCost: '2000',
          totalEstimatedCost: '10500',
          estimatedMaxGrantBeforeReduction: '4200',
          estimatedMaxGrant: '4000',
          minGrantReached: 'Yes',
          maxGrantReached: 'No',
          guidanceRead: 'Yes',
          applicationConfirmation: 'Confirmed'
        }
      }
      mockS3Client.send.mockResolvedValue({
        Body: {
          transformToString: vi.fn().mockResolvedValue(JSON.stringify({ eventData }))
        }
      })

      await processRawEvents(mockS3Client, [{ Key: 'custom.json' }], mockLogger, mockMetrics, mockDb)

      // this will match on the bespoke processor output for now,
      // will still pass when it matches on the custom processor in the next commit
      const stringifierInstances = vi.mocked(stringify).mock.results.map((r) => r.value)
      const wm2Stringifier = stringifierInstances.find((s) => {
        const matchingCall = s.write.mock.calls.find((call) => call[0].includes('water-456'))
        return matchingCall !== undefined
      })

      expect(wm2Stringifier).toBeDefined()
      expect(wm2Stringifier.write).toHaveBeenCalledWith([
        'water-456',
        '2026-12-18T12:00:00.000Z',
        'sbi',
        'name',
        'applicantName',
        'crn',
        'Yes',
        'Limited Company',
        '12345678',
        '87654321',
        'Agriculture',
        '123456',
        '654321',
        'A field',
        'Yes',
        'No',
        'Yes',
        'Farm',
        'One',
        'River',
        'Yes',
        'PLAN-123',
        'Yes',
        'Yes',
        'ABS-123',
        'Yes',
        'Yes',
        'Yes',
        'Yes',
        'Yes',
        '03',
        '2027',
        'Pump|Pipe',
        'No',
        'Yes',
        'Yes',
        '2026-12-18T12:00:00.000Z',
        '100',
        '20',
        '30',
        '25',
        '25',
        'Res 1',
        'Concrete',
        '1000',
        '10',
        '5',
        '7500',
        'Res 2',
        'Earth',
        '2000',
        '8',
        '4',
        '15000',
        'Res 3',
        'Plastic',
        '500',
        '12',
        '6',
        '5000',
        'Res 4',
        'Steel',
        '1500',
        '15',
        '7',
        '20000',
        '',
        '',
        '',
        '',
        '',
        '',
        '7500',
        '1000',
        '500',
        '2',
        '1000',
        '5',
        '2000',
        '10500',
        '4200',
        '4000',
        'Yes',
        'No',
        'Yes',
        'Confirmed'
      ])
      expect(wm2Stringifier.end).toHaveBeenCalled()
    })

    it('should filter events for custom processors if filter values do not match', async () => {
      repo.getAllReportingProcessors.mockResolvedValue(customProcessors)
      const eventData = {
        eventType: APPLICATION_CREATED,
        applicationType: 'other-type',
        applicationId: 'water-456'
      }
      mockS3Client.send.mockResolvedValue({
        Body: {
          transformToString: vi.fn().mockResolvedValue(JSON.stringify({ eventData }))
        }
      })

      await processRawEvents(mockS3Client, [{ Key: 'custom-filtered.json' }], mockLogger, mockMetrics, mockDb)

      const stringifierInstances = vi.mocked(stringify).mock.results.map((r) => r.value)
      const wm2Stringifier = stringifierInstances.find((s) =>
        s.write.mock.calls.some((call) => call[0].includes('water-456'))
      )
      expect(wm2Stringifier).toBeUndefined()
      stringifierInstances.forEach((s) => expect(s.end).toHaveBeenCalled())
    })
  })
})
