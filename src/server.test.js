import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createServer } from './server.js'
import {
  startConfigMessageSubscriber,
  stopConfigMessageSubscriber
} from '#/messaging/inbound/config-message-queue-subscriber.js'

vi.mock('#/messaging/inbound/config-message-queue-subscriber.js')
vi.mock('@hapi/hapi', () => ({
  default: {
    server: vi.fn().mockReturnValue({
      register: vi.fn().mockResolvedValue(undefined),
      events: {
        on: vi.fn()
      }
    })
  }
}))

describe('server', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should create a server and register start/stop events', async () => {
    const server = await createServer()

    expect(server.events.on).toHaveBeenCalledWith('start', expect.any(Function))
    expect(server.events.on).toHaveBeenCalledWith('stop', expect.any(Function))

    // Test the start event handler
    const startHandler = server.events.on.mock.calls.find((call) => call[0] === 'start')[1]
    const mockDb = { collection: vi.fn() }
    server.db = mockDb
    await startHandler()
    expect(startConfigMessageSubscriber).toHaveBeenCalledWith(mockDb)

    // Test the stop event handler
    const stopHandler = server.events.on.mock.calls.find((call) => call[0] === 'stop')[1]
    await stopHandler()
    expect(stopConfigMessageSubscriber).toHaveBeenCalled()
  })
})
