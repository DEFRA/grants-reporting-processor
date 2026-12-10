#!/bin/bash

# S3 buckets
aws s3 mb s3://local-grants-config-c11f1

# SQS queues
aws sqs create-queue --queue-name config-queue
aws sqs create-queue --queue-name feature-queue.fifo --attributes FifoQueue=true
