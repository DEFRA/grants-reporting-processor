import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  storeReportingProcessor,
  deleteReportingProcessor,
  getReportingProcessor
} from './reporting-processor-repository.js'

describe('reporting-processor-repository', () => {
  const mockCollection = {
    replaceOne: vi.fn(),
    deleteOne: vi.fn(),
    findOne: vi.fn()
  }
  const mockDb = {
    collection: vi.fn().mockReturnValue(mockCollection)
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('storeReportingProcessor', () => {
    it('should call replaceOne with upsert true', async () => {
      const data = { grant: 'grant1', processor: { some: 'config' } }
      await storeReportingProcessor(data, mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.replaceOne).toHaveBeenCalledWith({ grant: 'grant1' }, data, { upsert: true })
    })
  })

  describe('deleteReportingProcessor', () => {
    it('should call deleteOne for the given grant', async () => {
      await deleteReportingProcessor('grant1', mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.deleteOne).toHaveBeenCalledWith({ grant: 'grant1' })
    })
  })

  describe('getReportingProcessor', () => {
    it('should call findOne for the given grant', async () => {
      const mockResult = { grant: 'grant1', some: 'data' }
      mockCollection.findOne.mockResolvedValueOnce(mockResult)

      const result = await getReportingProcessor('grant1', mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.findOne).toHaveBeenCalledWith({ grant: 'grant1' })
      expect(result).toEqual(mockResult)
    })
  })
})
