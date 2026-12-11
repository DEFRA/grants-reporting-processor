import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createLogger } from '#/common/helpers/logging/logger.js'
import { config } from '#/config.js'
import { SqsSubscriber } from '@defra/grants-config-utils/sqs-subscriber'
import { processConfigMessage } from '#/messaging/inbound/process-config-message.js'
import { startConfigMessageSubscriber, stopConfigMessageSubscriber } from './config-message-queue-subscriber.js'

vi.mock('#/common/helpers/logging/logger.js')
vi.mock('@defra/grants-config-utils/sqs-subscriber')
vi.mock('./process-config-message.js')

describe('ConfigMessageQueueSubscriber', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    config.set('aws.sqs.configQueueUrl', 'http://localhost:4576/queue/config-queue')
    config.set('aws.region', 'eu-west-2')
    config.set('aws.endpointUrl', 'http://localhost:4576')
  })

  describe('startConfigMessageSubscriber', () => {
    it('should configure and start the SQS subscriber', async () => {
      const mockLogger = vi.fn()
      createLogger.mockReturnValueOnce(mockLogger)
      const mockDb = { collection: vi.fn() }

      await startConfigMessageSubscriber(mockDb)

      expect(SqsSubscriber).toHaveBeenCalledTimes(1)
      expect(SqsSubscriber).toHaveBeenCalledWith({
        awsEndpointUrl: 'http://localhost:4576',
        logger: mockLogger,
        region: 'eu-west-2',
        queueUrl: 'http://localhost:4576/queue/config-queue',
        onMessage: expect.any(Function)
      })
      expect(SqsSubscriber.mock.instances[0].start).toHaveBeenCalledTimes(1)
    })

    it('should pass message on via onMessage function', async () => {
      const mockLogger = { info: vi.fn() }
      createLogger.mockReturnValue(mockLogger)
      processConfigMessage.mockResolvedValueOnce()
      const mockDb = { collection: vi.fn() }

      const onMessage = await startConfigMessageSubscriber(mockDb)

      const mockMessage = { foo: 'bar' }
      const mockAttributes = { grant: 'grant1', version: '1.0.0', status: 'active' }
      const sentTimestamp = '1780599163000'

      await onMessage(mockMessage, mockAttributes, sentTimestamp)

      expect(mockLogger.info).toHaveBeenCalledTimes(1)
      expect(mockLogger.info).toHaveBeenCalledWith(mockAttributes, 'Received incoming config message')
      expect(processConfigMessage).toHaveBeenCalledTimes(1)
      expect(processConfigMessage).toHaveBeenCalledWith(mockMessage, mockLogger, mockAttributes, sentTimestamp, mockDb)
    })
  })

  describe('stopConfigMessageSubscriber', () => {
    it('should stop the SQS subscriber', async () => {
      const mockLogger = vi.fn()
      createLogger.mockReturnValueOnce(mockLogger)

      await startConfigMessageSubscriber()

      await stopConfigMessageSubscriber()

      const subscriberInstance = SqsSubscriber.mock.instances[0]

      expect(subscriberInstance.stop).toHaveBeenCalledTimes(1)
    })

    it('should do nothing if the SQS subscriber is not present', async () => {
      const mockLogger = vi.fn()
      createLogger.mockReturnValueOnce(mockLogger)

      await stopConfigMessageSubscriber()

      const subscriberInstance = SqsSubscriber.mock.instances[0]

      expect(subscriberInstance).toBeUndefined()
    })
  })
})
