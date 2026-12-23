import { Db, MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'

describe('#mongoDb', () => {
  let server

  describe('Set up', () => {
    beforeAll(async () => {
      // Dynamic import needed due to config being updated by vitest-mongodb
      const { createServer } = await import('#/server.js')

      server = await createServer()
      await server.initialize()
    })

    test('Server should have expected MongoDb decorators', () => {
      expect(server.db).toBeInstanceOf(Db)
      expect(server.mongoClient).toBeInstanceOf(MongoClient)
      expect(server.locker).toBeInstanceOf(LockManager)
    })

    test('MongoDb should have expected database name', () => {
      expect(server.db.databaseName).toBe('grants-reporting-processor')
    })

    test('MongoDb should have expected namespace', () => {
      expect(server.db.namespace).toBe('grants-reporting-processor')
    })
  })

  describe('Shut down', () => {
    beforeAll(async () => {
      // Dynamic import needed due to config being updated by vitest-mongodb
      const { createServer } = await import('#/server.js')

      server = await createServer()
      await server.initialize()
    })

    test('Should close Mongo client on server stop', async () => {
      const closeSpy = vi.spyOn(server.mongoClient, 'close')
      await server.stop({ timeout: 1000 })

      expect(closeSpy).toHaveBeenCalledWith(true)
    })

    test('Should log error if client.close fails', async () => {
      const { mongoDb } = await import('./mongodb.js')
      const mockClient = {
        db: vi.fn().mockReturnValue({
          collection: vi.fn().mockReturnValue({
            createIndex: vi.fn().mockResolvedValue()
          })
        }),
        close: vi.fn().mockRejectedValue(new Error('Close error'))
      }
      vi.spyOn(MongoClient, 'connect').mockResolvedValue(mockClient)

      const mockServer = {
        logger: {
          info: vi.fn(),
          error: vi.fn()
        },
        decorate: vi.fn(),
        events: {
          on: vi.fn()
        }
      }

      await mongoDb.plugin.register(mockServer, {
        mongoUrl: 'mongodb://localhost:27017',
        databaseName: 'test'
      })

      const stopCallback = mockServer.events.on.mock.calls.find((call) => call[0] === 'stop')[1]
      await stopCallback()

      expect(mockServer.logger.error).toHaveBeenCalledWith(expect.any(Error), 'failed to close mongo client')
    })
  })
})
