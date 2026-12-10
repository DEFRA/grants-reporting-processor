import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  storeReportingProcessorDocument,
  deleteReportingProcessorDocument,
  getReportingProcessorDocument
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

  describe('storeReportingProcessorDocument', () => {
    it('should call replaceOne with upsert true', async () => {
      const data = { grant: 'grant1', processor: { some: 'config' } }
      await storeReportingProcessorDocument(data, mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.replaceOne).toHaveBeenCalledWith({ grant: 'grant1' }, data, { upsert: true })
    })
  })

  describe('deleteReportingProcessorDocument', () => {
    it('should call deleteOne for the given grant', async () => {
      await deleteReportingProcessorDocument('grant1', mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.deleteOne).toHaveBeenCalledWith({ grant: 'grant1' })
    })
  })

  describe('getReportingProcessorDocument', () => {
    it('should call findOne for the given grant and return content', async () => {
      const mockResult = { grant: 'grant1', processor: { some: 'data' } }
      mockCollection.findOne.mockResolvedValueOnce(mockResult)

      const result = await getReportingProcessorDocument('grant1', mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.findOne).toHaveBeenCalledWith({ grant: 'grant1' })
      expect(result).toEqual(mockResult)
    })

    it('should return null if no document found', async () => {
      mockCollection.findOne.mockResolvedValueOnce(null)

      const result = await getReportingProcessorDocument('grant1', mockDb)

      expect(result).toBeNull()
    })
  })
})
