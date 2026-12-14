import { describe, it, expect, vi, beforeEach } from 'vitest'
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import { config } from '#/config.js'

vi.mock('@aws-sdk/client-s3')
vi.mock('#/config.js')

describe('s3 helper', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  describe('getS3Client', () => {
    it('should create an S3 client with config values', async () => {
      const { getS3Client } = await import('./s3.js')
      config.get.mockImplementation((key) => {
        if (key === 'aws.region') return 'eu-west-2'
        if (key === 'aws.endpointUrl') return 'http://localhost:4566'
        return null
      })

      const client = getS3Client()

      expect(S3Client).toHaveBeenCalledWith({
        region: 'eu-west-2',
        endpoint: 'http://localhost:4566',
        forcePathStyle: true
      })
      expect(client).toBeDefined()
    })

    it('should return the same instance on subsequent calls', async () => {
      const { getS3Client } = await import('./s3.js')
      const client1 = getS3Client()
      const client2 = getS3Client()
      expect(client1).toBe(client2)
      expect(S3Client).toHaveBeenCalledTimes(1)
    })

    it('should not include endpoint if endpointUrl is not provided', async () => {
      const { getS3Client } = await import('./s3.js')
      config.get.mockImplementation((key) => {
        if (key === 'aws.region') return 'eu-west-2'
        if (key === 'aws.endpointUrl') return null
        return null
      })

      const client = getS3Client()

      expect(S3Client).toHaveBeenCalledWith({
        region: 'eu-west-2'
      })
      expect(client).toBeDefined()
    })
  })

  describe('getJsonObject', () => {
    it('should fetch and parse a JSON object from S3', async () => {
      const { getJsonObject } = await import('./s3.js')
      const mockBody = {
        transformToString: vi.fn().mockResolvedValue(JSON.stringify({ foo: 'bar' }))
      }
      const mockResponse = { Body: mockBody }

      const mockSend = vi.fn().mockResolvedValue(mockResponse)
      S3Client.prototype.send = mockSend

      const result = await getJsonObject('my-bucket', 'my-key')

      expect(mockSend).toHaveBeenCalledWith(expect.any(GetObjectCommand))
      const command = mockSend.mock.calls[0][0]
      expect(command).toBeInstanceOf(GetObjectCommand)
      expect(result).toEqual({ foo: 'bar' })
    })

    it('should throw an error if JSON parsing fails', async () => {
      const { getJsonObject } = await import('./s3.js')
      const mockBody = {
        transformToString: vi.fn().mockResolvedValue('invalid json')
      }
      const mockResponse = { Body: mockBody }

      const mockSend = vi.fn().mockResolvedValue(mockResponse)
      S3Client.prototype.send = mockSend

      await expect(getJsonObject('my-bucket', 'my-key')).rejects.toThrow()
    })
  })
})
