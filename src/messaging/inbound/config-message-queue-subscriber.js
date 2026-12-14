import { createLogger } from '#/common/helpers/logging/logger.js'
import { config } from '#/config.js'
import { processConfigMessage } from './process-config-message.js'
import { SqsSubscriber } from '@defra/grants-config-utils/sqs-subscriber'

let inputMessageSubscriber

export async function startConfigMessageSubscriber(db) {
  const onMessage = async (message, attributes, sentTimestamp) => {
    createLogger().info(attributes, 'Received incoming config message')
    await processConfigMessage(message, createLogger(), attributes, sentTimestamp, db)
  }

  inputMessageSubscriber = new SqsSubscriber({
    queueUrl: config.get('aws.sqs.configQueueUrl'),
    logger: createLogger(),
    region: config.get('aws.region'),
    awsEndpointUrl: config.get('aws.endpointUrl'),
    onMessage
  })

  await inputMessageSubscriber.start()

  return onMessage
}

export async function stopConfigMessageSubscriber() {
  if (inputMessageSubscriber) {
    await inputMessageSubscriber.stop()
  }
}
