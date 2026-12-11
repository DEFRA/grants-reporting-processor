import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  storeReportingProcessorsDocument,
  deleteReportingProcessorsDocument,
  getReportingProcessorsDocument
} from './reporting-processors-repository.js'

describe('reporting-processors-repository', () => {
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

  describe('storeReportingProcessorsDocument', () => {
    it('should call replaceOne with upsert true', async () => {
      const data = { grant: 'grant1', processors: [{ name: 'test' }] }
      await storeReportingProcessorsDocument(data, mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.replaceOne).toHaveBeenCalledWith({ grant: 'grant1' }, data, { upsert: true })
    })
  })

  describe('deleteReportingProcessorsDocument', () => {
    it('should call deleteOne for the given grant', async () => {
      await deleteReportingProcessorsDocument('grant1', mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.deleteOne).toHaveBeenCalledWith({ grant: 'grant1' })
    })
  })

  describe('getReportingProcessorsDocument', () => {
    it('should call findOne for the given grant and return content', async () => {
      const mockResult = { grant: 'grant1', processor: { some: 'data' } }
      mockCollection.findOne.mockResolvedValueOnce(mockResult)

      const result = await getReportingProcessorsDocument('grant1', mockDb)

      expect(mockDb.collection).toHaveBeenCalledWith('reporting-processors')
      expect(mockCollection.findOne).toHaveBeenCalledWith({ grant: 'grant1' })
      expect(result).toEqual(mockResult)
    })

    it('should return null if no document found', async () => {
      mockCollection.findOne.mockResolvedValueOnce(null)

      const result = await getReportingProcessorsDocument('grant1', mockDb)

      expect(result).toBeNull()
    })
  })
})
