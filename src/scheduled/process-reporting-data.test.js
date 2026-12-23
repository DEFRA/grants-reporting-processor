import { describe, it, expect, vi, beforeEach } from 'vitest'
import cron from 'node-cron'
import { config } from '../config.js'
import { initialiseClient, listAllFiles } from '@defra/grants-config-utils/s3-interactions'
import { createS3Client } from '@defra/grants-config-utils/s3-client'
import { PutObjectCommand } from '@aws-sdk/client-s3'
import * as fsPromises from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'
import { startProcessReportingDataJob, processReportingDataJob } from './process-reporting-data.js'
import { processRawEvents } from '../services/reporting-data-service.js'

vi.mock('node:timers/promises', () => ({
  setTimeout: vi.fn().mockResolvedValue()
}))

vi.mock('node-cron', () => ({
  default: {
    schedule: vi.fn()
  }
}))

vi.mock('../config.js', () => ({
  config: {
    get: vi.fn()
  }
}))

vi.mock('@defra/grants-config-utils/s3-interactions', () => ({
  initialiseClient: vi.fn(),
  listAllFiles: vi.fn()
}))

vi.mock('@defra/grants-config-utils/s3-client', () => ({
  createS3Client: vi.fn()
}))

vi.mock('@aws-sdk/client-s3', () => ({
  PutObjectCommand: vi.fn(),
  GetObjectCommand: vi.fn()
}))

vi.mock('../services/reporting-data-service.js', () => ({
  processRawEvents: vi.fn()
}))

vi.mock('node:fs/promises', () => ({
  rm: vi.fn().mockResolvedValue(),
  readdir: vi.fn().mockResolvedValue(['events.csv']),
  readFile: vi.fn().mockResolvedValue(Buffer.from('csv-content'))
}))

vi.mock('node:fs', () => ({
  createReadStream: vi.fn().mockReturnValue({})
}))

describe('process-reporting-data', () => {
  let mockServer

  beforeEach(() => {
    vi.clearAllMocks()
    mockServer = {
      logger: {
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn()
      },
      metrics: {
        counter: vi.fn()
      },
      sharepoint: {
        createDirectory: vi.fn().mockResolvedValue(),
        uploadFile: vi.fn().mockResolvedValue()
      }
    }
  })

  describe('startProcessReportingDataJob', () => {
    it('should schedule the job correctly', () => {
      config.get.mockReturnValue('0 0 * * *')
      startProcessReportingDataJob(mockServer)
      expect(cron.schedule).toHaveBeenCalledWith('0 0 * * *', expect.any(Function), {
        scheduled: true,
        timezone: 'UTC'
      })
    })
  })

  describe('processReportingDataJob', () => {
    it('should process reporting data successfully', async () => {
      const mockFiles = [{ Key: 'file1.json' }]
      listAllFiles.mockResolvedValue(mockFiles)
      processRawEvents.mockResolvedValue('/tmp/reporting-data-123')

      const mockS3Client = {
        send: vi.fn().mockResolvedValue({})
      }
      initialiseClient.mockReturnValue(mockS3Client)
      createS3Client.mockReturnValue(mockS3Client)

      config.get.mockImplementation((key) => {
        if (key === 'aws.region') return 'us-east-1'
        if (key === 'aws.endpointUrl') return 'http://localhost:4566'
        if (key === 'aws.s3.forcePathStyle') return true
        if (key === 'aws.s3.rawBucketName') return 'raw-bucket'
        if (key === 'aws.s3.grantsEventsPrefix') return 'grants'
        if (key === 'aws.s3.outputBucketName') return 'output-bucket'
        if (key === 'cdpEnvironment') return 'dev'
        return null
      })

      await processReportingDataJob(mockServer)

      expect(initialiseClient).toHaveBeenCalledWith({
        region: 'us-east-1',
        endpoint: 'http://localhost:4566',
        forcePathStyle: true,
        bucketNameOverride: 'raw-bucket'
      })
      expect(listAllFiles).toHaveBeenCalledWith(mockServer.logger, 'grants')
      expect(processRawEvents).toHaveBeenCalledWith(
        mockS3Client,
        mockFiles,
        mockServer.logger,
        mockServer.metrics,
        mockServer.db
      )
      expect(fsPromises.readdir).toHaveBeenCalledWith('/tmp/reporting-data-123')
      expect(mockServer.sharepoint.createDirectory).toHaveBeenCalledWith(
        expect.stringMatching(/^Reporting\/dev\/\d{4}\/\d{2}$/)
      )
      expect(mockS3Client.send).toHaveBeenCalledWith(expect.any(PutObjectCommand))
      expect(mockServer.sharepoint.uploadFile).toHaveBeenCalled()
      expect(fsPromises.rm).toHaveBeenCalledWith('/tmp/reporting-data-123', expect.any(Object))
      expect(mockServer.logger.info).toHaveBeenCalledWith('Process reporting data job completed successfully')
    })

    it('should sort files in ascending order according to the file key so that AGREEMENT_CREATED events are processed first', async () => {
      const mockFiles = [
        { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000002.json' },
        { Key: 'grants/AGREEMENT_CREATED/1700000000001.json' },
        { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000001.json' },
        { Key: 'grants/AGREEMENT_CREATED/1700000000000.json' }
      ]
      listAllFiles.mockResolvedValue(mockFiles)
      processRawEvents.mockResolvedValue('/tmp/reporting-data-123')

      const mockS3Client = {
        send: vi.fn().mockResolvedValue({})
      }
      initialiseClient.mockReturnValue(mockS3Client)
      createS3Client.mockReturnValue(mockS3Client)

      config.get.mockImplementation((key) => {
        if (key === 'aws.region') return 'us-east-1'
        if (key === 'aws.endpointUrl') return 'http://localhost:4566'
        if (key === 'aws.s3.forcePathStyle') return true
        if (key === 'aws.s3.rawBucketName') return 'raw-bucket'
        if (key === 'aws.s3.grantsEventsPrefix') return 'custom-prefix'
        if (key === 'aws.s3.outputBucketName') return 'output-bucket'
        if (key === 'cdpEnvironment') return 'dev'
        return null
      })

      await processReportingDataJob(mockServer)

      expect(listAllFiles).toHaveBeenCalledWith(mockServer.logger, 'custom-prefix')
      expect(processRawEvents).toHaveBeenCalledWith(
        mockS3Client,
        [
          { Key: 'grants/AGREEMENT_CREATED/1700000000000.json' },
          { Key: 'grants/AGREEMENT_CREATED/1700000000001.json' },
          { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000001.json' },
          { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000002.json' }
        ],
        mockServer.logger,
        mockServer.metrics,
        mockServer.db
      )
    })

    it('should sort files oldest first when some file names also carry a message id', async () => {
      const mockFiles = [
        { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000002-0a1b2c3d-1111-4222-8333-444444444444.json' },
        { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000003.json' },
        { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000000-ffffffff-1111-4222-8333-444444444444.json' },
        { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000001.json' }
      ]
      listAllFiles.mockResolvedValue(mockFiles)
      processRawEvents.mockResolvedValue('/tmp/reporting-data-123')

      const mockS3Client = {
        send: vi.fn().mockResolvedValue({})
      }
      initialiseClient.mockReturnValue(mockS3Client)
      createS3Client.mockReturnValue(mockS3Client)

      config.get.mockImplementation((key) => {
        if (key === 'aws.s3.grantsEventsPrefix') return 'custom-prefix'
        if (key === 'cdpEnvironment') return 'dev'
        return null
      })

      await processReportingDataJob(mockServer)

      expect(processRawEvents).toHaveBeenCalledWith(
        mockS3Client,
        [
          { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000000-ffffffff-1111-4222-8333-444444444444.json' },
          { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000001.json' },
          { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000002-0a1b2c3d-1111-4222-8333-444444444444.json' },
          { Key: 'grants/AGREEMENT_STATUS_CHANGED/1700000000003.json' }
        ],
        mockServer.logger,
        mockServer.metrics,
        mockServer.db
      )
    })

    it('should not call processRawEvents if no files found', async () => {
      listAllFiles.mockResolvedValue([])

      await processReportingDataJob(mockServer)

      expect(listAllFiles).toHaveBeenCalled()
      expect(processRawEvents).not.toHaveBeenCalled()
      expect(mockServer.logger.info).toHaveBeenCalledWith('No files to process')
    })

    it('should log an error and retry if job fails and cleanup tempDir if it was created', async () => {
      const error = new Error('Major failure')
      const mockTempDir = '/tmp/reporting-data-123'
      listAllFiles.mockResolvedValue([{ Key: 'file1.json' }])
      processRawEvents.mockResolvedValue(mockTempDir)
      fsPromises.readdir.mockRejectedValue(error)

      await processReportingDataJob(mockServer)

      expect(mockServer.logger.error).toHaveBeenCalledWith(
        error,
        'Error running processReportingData job (attempt 1) - {}'
      )
      expect(mockServer.logger.error).toHaveBeenCalledWith(
        error,
        'Error running processReportingData job (attempt 2) - {}'
      )
      expect(mockServer.logger.error).toHaveBeenCalledWith(
        error,
        'Error running processReportingData job (attempt 3) - {}'
      )
      expect(mockServer.logger.error).toHaveBeenCalledWith(
        error,
        'Error running processReportingData job (attempt 4) - {}'
      )
      expect(mockServer.logger.error).toHaveBeenCalledWith('All retries resulted in failure for processReportingData')
      expect(setTimeout).toHaveBeenCalledTimes(3)
      expect(setTimeout).toHaveBeenNthCalledWith(1, 60000)
      expect(setTimeout).toHaveBeenNthCalledWith(2, 300000)
      expect(setTimeout).toHaveBeenNthCalledWith(3, 1200000)
      expect(fsPromises.rm).toHaveBeenCalledTimes(4)
    })

    it('should log an error and return if no files generated', async () => {
      listAllFiles.mockResolvedValue([{ Key: 'file1.json' }])
      processRawEvents.mockResolvedValue('/tmp/reporting-data-123')
      fsPromises.readdir.mockResolvedValue([])

      await processReportingDataJob(mockServer)

      expect(mockServer.logger.info).toHaveBeenCalledWith('No files generated')
      expect(fsPromises.rm).toHaveBeenCalledWith('/tmp/reporting-data-123', expect.any(Object))
    })

    it('should log an error and handle cleanup failure', async () => {
      const mockTempDir = '/tmp/reporting-data-123'
      const error = new Error('Process failure')
      const rmError = new Error('RM failure')

      listAllFiles.mockResolvedValue([{ Key: 'file1.json' }])
      processRawEvents.mockResolvedValue(mockTempDir)
      fsPromises.readdir.mockRejectedValue(error)
      fsPromises.rm.mockRejectedValue(rmError)

      await processReportingDataJob(mockServer)

      expect(mockServer.logger.error).toHaveBeenCalledWith(rmError, 'Failed to clean up temporary directory')
    })
  })
})
