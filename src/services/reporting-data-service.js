import { mkdtemp, rm } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { stringify } from 'csv-stringify'
import { config } from '../config.js'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import {
  AGREEMENT_CREATED,
  AGREEMENT_STATUS_CHANGED,
  CLAIM_SUBMITTED,
  APPLICATION_STATUS_CHANGED,
  APPLICATION_CREATED,
  UNSUBMITTED_APPLICATIONS
} from '@defra/grants-reporting-publisher/constants'
import { EVENT_PROCESSED, trackEvent } from '#/common/helpers/logging/logger.js'
import { valueOrEmptyString } from '#/common/helpers/utils.js'
import {
  WATER_MANAGEMENT_COLUMNS,
  processWaterManagementApplication,
  handleOtherColumns,
  handleOptionalAnswerColumn,
  handleBusinessNameColumn
} from './water-management-processor.js'
import {
  UNSUBMITTED_APPLICATIONS_COLUMNS,
  createUnsubmittedApplicationsSnapshots,
  holdBackUnsubmittedApplications,
  trackUnsubmittedApplicationsSnapshot,
  unsubmittedApplicationRows
} from './unsubmitted-applications-processor.js'

const CSV_FILES = {
  agreements: [
    'SBI',
    'Agreement_ID',
    'Agreement_Type',
    'Agreement_status',
    'Agreement_start_date',
    'Agreement_end_date',
    'Agreement_value'
  ],
  claims: ['SBI', 'Agreement_ID', 'Claim_ID', 'claim_status', 'Claim_receipt_dt', 'Claim_paid_date', 'claim_value'],
  optiondata: [
    'Agreement_ID',
    'Parcel_reference',
    'Parcel_Size_under_agreement',
    'Option_code',
    'Option_year',
    'Option_start_dt',
    'Option_end_dt',
    'Option_qty',
    'Option_value'
  ],
  transactional: ['Reference', 'Status', 'Event_dt', 'User_id'],
  parcels: ['Agreement_ID', 'Parcel_reference'],
  'water-management-applications': WATER_MANAGEMENT_COLUMNS,
  'unsubmitted-applications': UNSUBMITTED_APPLICATIONS_COLUMNS
}

const transforms = {
  handleOptionalAnswerColumn: (eventField, eventData) => handleOptionalAnswerColumn(eventField, eventData),
  handleBusinessNameColumn: (eventField, eventData) => handleBusinessNameColumn(eventField, eventData),
  handleOtherColumns: (eventField, eventData) => handleOtherColumns(eventField, eventData)
}

const AGREEMENT_STATUS_INDEX = 3
const AGREEMENT_STARTDATE_INDEX = 4
const AGREEMENT_ENDDATE_INDEX = 5
const AGREEMENT_VALUE_INDEX = 6

const OPTION_PARCEL_REF_INDEX = 1
const OPTION_PARCEL_SIZE_INDEX = 2

const padStart = (number) => {
  return number.toString().padStart(2, '0')
}

const createCsvFilename = (prefix) => {
  const now = new Date()
  return `${prefix} ${now.getFullYear()}-${padStart(now.getMonth() + 1)}-${padStart(now.getDate())} ${padStart(now.getHours())}${padStart(now.getMinutes())}${padStart(now.getSeconds())}.csv`
}

/**
 * Processes raw events from S3 and generates CSV files in a temporary directory.
 * @param s3Client
 * @param {Array<Object>} files List of files from S3 to process.
 * @param {Object} logger Logger instance.
 * @param {Object} metrics Metrics instance.
 * @returns {Promise<string>} Path to the temporary directory containing the generated CSV files.
 */
export const processRawEvents = async (s3Client, files, logger, metrics) => {
  let tempDir
  const activeStreams = []
  const agreementRows = new Map()
  const partialOptionsRows = new Map()
  const flushedOptionsAgreements = new Set()
  const unsubmittedApplicationsSnapshots = createUnsubmittedApplicationsSnapshots()

  try {
    // Create temp directory for CSV files
    tempDir = await mkdtemp(join(tmpdir(), 'reporting-data-'))
    logger.info({ tempDir }, 'Created temporary directory for processing')

    // Initialise CSV stringifiers and write streams
    const targets = {}
    for (const [filePrefix, columns] of Object.entries(CSV_FILES)) {
      const stringifier = stringify({ header: true, columns })
      const fileName = createCsvFilename(filePrefix)
      const filePath = join(tempDir, fileName)
      const writeStream = createWriteStream(filePath)

      const streamPipeline = pipeline(stringifier, writeStream)
      targets[filePrefix] = { stringifier, streamPipeline }
      activeStreams.push(streamPipeline)
    }

    // Read from datastore once happy with CSV output
    // NOSONAR
    const customProcessors = [
      {
        filePrefix: 'water-management-applications2',
        eventType: APPLICATION_CREATED,
        eventFilterField: 'applicationType',
        eventFilterValues: ['water-management'],
        columnDefinitions: [
          {
            target: 'ApplicationId',
            source: 'applicationId'
          },
          {
            target: 'ReceiptDate',
            source: 'applicationReceiptDate',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'SBI',
            source: 'sbi',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'BusinessName',
            source: 'name',
            transform: 'handleBusinessNameColumn'
          },
          {
            target: 'ApplicantFullName',
            source: 'applicantName',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'CRN',
            source: 'crn',
            transform: 'handleOptionalAnswerColumn'
          },
          {
            target: 'businessDetailsUpToDate',
            source: 'businessDetailsUpToDate',
            transform: 'handleOtherColumns'
          },
          {
            target: 'yourLegalStatus',
            source: 'yourLegalStatus',
            transform: 'handleOtherColumns'
          },
          {
            target: 'companyNumber',
            source: 'companyNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'charityNumber',
            source: 'charityNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'sectorsIrrigated',
            source: 'sectorsIrrigated',
            transform: 'handleOtherColumns'
          },
          {
            target: 'projectLocated__easting',
            source: 'projectLocated__easting',
            transform: 'handleOtherColumns'
          },
          {
            target: 'projectLocated__northing',
            source: 'projectLocated__northing',
            transform: 'handleOtherColumns'
          },
          {
            target: 'projectLocatedDescription',
            source: 'projectLocatedDescription',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmCorrectLocationSelected',
            source: 'confirmCorrectLocationSelected',
            transform: 'handleOtherColumns'
          },
          {
            target: 'workStartedYet',
            source: 'workStartedYet',
            transform: 'handleOtherColumns'
          },
          {
            target: 'eligibleOrganisation',
            source: 'eligibleOrganisation',
            transform: 'handleOtherColumns'
          },
          {
            target: 'organisationType',
            source: 'organisationType',
            transform: 'handleOtherColumns'
          },
          {
            target: 'businessesUsingWater',
            source: 'businessesUsingWater',
            transform: 'handleOtherColumns'
          },
          {
            target: 'whereWaterWillComeFrom',
            source: 'whereWaterWillComeFrom',
            transform: 'handleOtherColumns'
          },
          {
            target: 'havePlanningPermission',
            source: 'havePlanningPermission',
            transform: 'handleOtherColumns'
          },
          {
            target: 'planningPermissionReferenceNumber',
            source: 'planningPermissionReferenceNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmWillGetPlanningPermission',
            source: 'confirmWillGetPlanningPermission',
            transform: 'handleOtherColumns'
          },
          {
            target: 'haveAbstractionLicence',
            source: 'haveAbstractionLicence',
            transform: 'handleOtherColumns'
          },
          {
            target: 'abstractionLicenceConsentNumber',
            source: 'abstractionLicenceConsentNumber',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmWillGetAbstractionLicence',
            source: 'confirmWillGetAbstractionLicence',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmWantToContinueOnScorePage',
            source: 'confirmWantToContinueOnScorePage',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmConsultedWithTenants',
            source: 'confirmConsultedWithTenants',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmHaveTenancyAgreement',
            source: 'confirmHaveTenancyAgreement',
            transform: 'handleOtherColumns'
          },
          {
            target: 'confirmHaveAgreements',
            source: 'confirmHaveAgreements',
            transform: 'handleOtherColumns'
          },
          {
            target: 'expectedProjectStartDate__month',
            source: 'expectedProjectStartDate__month',
            transform: 'handleOtherColumns'
          },
          {
            target: 'expectedProjectStartDate__year',
            source: 'expectedProjectStartDate__year',
            transform: 'handleOtherColumns'
          },
          {
            target: 'itemsPlanningToInstall',
            source: 'itemsPlanningToInstall',
            transform: 'handleOtherColumns'
          },
          {
            target: 'moreThanOneReservoir',
            source: 'moreThanOneReservoir',
            transform: 'handleOtherColumns'
          },
          {
            target: 'understandNoGuaranteedSuccessOnEstimatedCostPage',
            source: 'understandNoGuaranteedSuccessOnEstimatedCostPage',
            transform: 'handleOtherColumns'
          },
          {
            target: 'acceptTermsAndConditionsOnSubmitApplicationPage',
            source: 'acceptTermsAndConditionsOnSubmitApplicationPage',
            transform: 'handleOtherColumns'
          },
          {
            target: 'detailsConfirmedAt',
            source: 'detailsConfirmedAt',
            transform: 'handleOtherColumns'
          },
          {
            target: 'totalScore',
            source: 'totalScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'sectorScore',
            source: 'sectorScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'scarcityScore',
            source: 'scarcityScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'collaborationScore',
            source: 'collaborationScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'planningAbstractionScore',
            source: 'planningAbstractionScore',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Name',
            source: 'reservoir1Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Type',
            source: 'reservoir1Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Size',
            source: 'reservoir1Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1HighCostPerUnit',
            source: 'reservoir1HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1LowCostPerUnit',
            source: 'reservoir1LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir1Cost',
            source: 'reservoir1Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Name',
            source: 'reservoir2Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Type',
            source: 'reservoir2Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Size',
            source: 'reservoir2Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2HighCostPerUnit',
            source: 'reservoir2HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2LowCostPerUnit',
            source: 'reservoir2LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir2Cost',
            source: 'reservoir2Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Name',
            source: 'reservoir3Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Type',
            source: 'reservoir3Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Size',
            source: 'reservoir3Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3HighCostPerUnit',
            source: 'reservoir3HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3LowCostPerUnit',
            source: 'reservoir3LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir3Cost',
            source: 'reservoir3Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Name',
            source: 'reservoir4Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Type',
            source: 'reservoir4Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Size',
            source: 'reservoir4Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4HighCostPerUnit',
            source: 'reservoir4HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4LowCostPerUnit',
            source: 'reservoir4LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir4Cost',
            source: 'reservoir4Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Name',
            source: 'reservoir5Name',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Type',
            source: 'reservoir5Type',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Size',
            source: 'reservoir5Size',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5HighCostPerUnit',
            source: 'reservoir5HighCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5LowCostPerUnit',
            source: 'reservoir5LowCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoir5Cost',
            source: 'reservoir5Cost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'reservoirCost',
            source: 'reservoirCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterStorageCapacity',
            source: 'waterStorageCapacity',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterDistributionLength',
            source: 'waterDistributionLength',
            transform: 'handleOtherColumns'
          },
          {
            target: 'distNetworkCostPerUnit',
            source: 'distNetworkCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterDistributionNetworkCost',
            source: 'waterDistributionNetworkCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'tanksCostPerUnit',
            source: 'tanksCostPerUnit',
            transform: 'handleOtherColumns'
          },
          {
            target: 'waterTanksCost',
            source: 'waterTanksCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'totalEstimatedCost',
            source: 'totalEstimatedCost',
            transform: 'handleOtherColumns'
          },
          {
            target: 'estimatedMaxGrantBeforeReduction',
            source: 'estimatedMaxGrantBeforeReduction',
            transform: 'handleOtherColumns'
          },
          {
            target: 'estimatedMaxGrant',
            source: 'estimatedMaxGrant',
            transform: 'handleOtherColumns'
          },
          {
            target: 'minGrantReached',
            source: 'minGrantReached',
            transform: 'handleOtherColumns'
          },
          {
            target: 'maxGrantReached',
            source: 'maxGrantReached',
            transform: 'handleOtherColumns'
          },
          {
            target: 'guidanceRead',
            source: 'guidanceRead',
            transform: 'handleOtherColumns'
          },
          {
            target: 'applicationConfirmation',
            source: 'applicationConfirmation',
            transform: 'handleOtherColumns'
          }
        ]
      }
    ]
    const customProcessorTargets = {}
    for (const customProcessor of customProcessors) {
      const columns = customProcessor.columnDefinitions.map(({ target }) => target)
      const stringifier = stringify({ header: true, columns })
      const fileName = createCsvFilename(customProcessor.filePrefix)
      const filePath = join(tempDir, fileName)
      const writeStream = createWriteStream(filePath)
      const streamPipeline = pipeline(stringifier, writeStream)

      customProcessorTargets[customProcessor.filePrefix] = { stringifier, streamPipeline, ...customProcessor }
      activeStreams.push(streamPipeline)
    }

    for (const file of files) {
      try {
        const getParams = {
          Bucket: config.get('aws.s3.rawBucketName'),
          Key: file.Key
        }
        const response = await s3Client.send(new GetObjectCommand(getParams))
        const content = await response.Body.transformToString()
        const event = JSON.parse(content)

        const eventData = event.eventData

        // standard report processing of event
        writeOrHoldBackRow({
          eventData,
          publishedAt: event.datetime,
          targets,
          agreementRows,
          partialOptionsRows,
          flushedOptionsAgreements,
          unsubmittedApplicationsSnapshots,
          metrics,
          logger,
          fileKey: file.Key
        })

        // custom report processing of event
        for (const customProcessorTarget of Object.values(customProcessorTargets)) {
          if (customProcessorTarget.eventType === eventData.eventType) {
            const { eventFilterField, eventFilterValues, columnDefinitions } = customProcessorTarget

            if (eventFilterField && !eventFilterValues?.includes(eventData[eventFilterField])) {
              continue
            }

            const row = columnDefinitions.map(({ source, transform }) => {
              const rawValue = eventData[source]
              return transform ? transforms[transform](source, eventData) : rawValue
            })
            customProcessorTarget.stringifier.write(row)
          }
        }
      } catch (fileError) {
        logger.error(fileError, `Failed to process individual file - ${file.Key}`)
      }
    }

    for (const [, agreementRowData] of agreementRows.entries()) {
      targets['agreements'].stringifier.write(agreementRowData)
    }

    for (const [, optionsRows] of partialOptionsRows.entries()) {
      for (const rowData of optionsRows) {
        targets['optiondata'].stringifier.write(rowData)
      }
    }

    // Tracked once per run, not per event: only the snapshot the CSV uses counts, and the dashboard reads its total.
    trackUnsubmittedApplicationsSnapshot(unsubmittedApplicationsSnapshots, logger)
    for (const rowData of unsubmittedApplicationRows(unsubmittedApplicationsSnapshots)) {
      targets['unsubmitted-applications'].stringifier.write(rowData)
    }

    // Finalise all CSV stringifiers
    for (const target of Object.values(targets)) {
      target.stringifier.end()
    }

    // Wait for all files to be fully written to disk
    await Promise.all(activeStreams)
    logger.info('All CSV files finalised on disk')

    return tempDir
  } catch (error) {
    logger.error(error, 'Error generating CSV files')
    await cleanupTempDir(tempDir, logger)

    throw error
  }
}

const cleanupTempDir = async (tempDir, logger) => {
  if (tempDir) {
    try {
      await rm(tempDir, { recursive: true, force: true })
      logger.info({ tempDir }, 'Cleaned up temporary directory after error')
    } catch (rmError) {
      logger.error(rmError, 'Failed to clean up temporary directory after error')
    }
  }
}

const writeOrHoldBackRow = ({
  eventData,
  publishedAt,
  targets,
  agreementRows,
  partialOptionsRows,
  flushedOptionsAgreements,
  unsubmittedApplicationsSnapshots,
  metrics,
  logger,
  fileKey
}) => {
  if (eventData.eventType === AGREEMENT_CREATED) {
    writeAgreementCreatedEvent({
      targets,
      eventData,
      agreementRows,
      partialOptionsRows,
      flushedOptionsAgreements,
      metrics,
      logger,
      fileKey
    })
    trackEvent(logger, EVENT_PROCESSED, AGREEMENT_CREATED, {
      reference: `agreementId: ${eventData.agreementId}`
    })
  } else if (eventData.eventType === AGREEMENT_STATUS_CHANGED) {
    writeAgreementStatusEvent(targets, eventData, agreementRows, partialOptionsRows, flushedOptionsAgreements, metrics)
    trackEvent(logger, EVENT_PROCESSED, AGREEMENT_STATUS_CHANGED, {
      reference: `agreementId: ${eventData.agreementId}, status: ${eventData.agreementStatus}`
    })
  } else if (eventData.eventType === APPLICATION_STATUS_CHANGED) {
    writeApplicationStatusEvent(targets, eventData)
    trackEvent(logger, EVENT_PROCESSED, APPLICATION_STATUS_CHANGED, {
      reference: `applicationId: ${eventData.applicationId}, status: ${eventData.applicationStatus}, type: ${eventData.applicationType}`
    })
  } else if (eventData.eventType === CLAIM_SUBMITTED) {
    writeClaimSubmittedEvent(targets, eventData)
    writeClaimStatusEvent(targets, eventData)
    trackEvent(logger, EVENT_PROCESSED, CLAIM_SUBMITTED, {
      reference: `agreementId: ${eventData.agreementId}, claimId: ${eventData.claimId}`
    })
  } else if (eventData.eventType === APPLICATION_CREATED) {
    writeApplicationCreatedEvent({
      targets,
      eventData
    })
    trackEvent(logger, EVENT_PROCESSED, APPLICATION_CREATED, {
      reference: `applicationId: ${eventData.applicationId}, type: ${eventData.applicationType}`
    })
  } else if (eventData.eventType === UNSUBMITTED_APPLICATIONS) {
    holdBackUnsubmittedApplications(eventData, fileKey, publishedAt, unsubmittedApplicationsSnapshots)
  } else {
    throw new Error(`Unknown event type: ${eventData.eventType}`)
  }
}

const writeAgreementCreatedEvent = ({
  targets,
  eventData,
  agreementRows,
  partialOptionsRows,
  flushedOptionsAgreements,
  metrics,
  logger,
  fileKey
}) => {
  const agreementRowData = [
    eventData.sbi,
    eventData.agreementId,
    eventData.agreementType,
    eventData.agreementStatus,
    valueOrEmptyString(eventData.agreementStartDate),
    valueOrEmptyString(eventData.agreementEndDate),
    valueOrEmptyString(eventData.agreementValue)
  ]
  // Hold back all agreement rows until all status change events have been processed
  agreementRows.set(eventData.agreementId, agreementRowData)

  if (eventData.parcels?.length) {
    for (const parcel of eventData.parcels) {
      targets['parcels'].stringifier.write([eventData.agreementId, parcel])
    }
  } else {
    //temporarily log this as we need to find out which events are missing parcels
    logger.warn(`Agreement created event missing parcels: fileKey: ${fileKey}, agreementId: ${eventData.agreementId}`)
  }

  writeOrHoldBackOptionsRows(eventData, targets, partialOptionsRows, flushedOptionsAgreements, metrics)
}

const writeOrHoldBackOptionsRows = (eventData, targets, partialOptionsRows, flushedOptionsAgreements, metrics) => {
  if (flushedOptionsAgreements.has(eventData.agreementId)) {
    return
  }

  if (eventData.options?.length) {
    const optionsRows = eventData.options.map((option) => [
      eventData.agreementId,
      option.parcelReference,
      valueOrEmptyString(option.parcelSizeUnderAgreement),
      option.optionCode,
      autoPopulateOptionYear(option, metrics),
      valueOrEmptyString(option.optionStartDate),
      valueOrEmptyString(option.optionEndDate),
      valueOrEmptyString(option.optionQuantity),
      valueOrEmptyString(option.optionValue)
    ])

    if (optionsRows.some((row) => !isOptionsRowComplete(row))) {
      partialOptionsRows.set(eventData.agreementId, optionsRows)
    } else {
      for (const rowData of optionsRows) {
        targets['optiondata'].stringifier.write(rowData)
      }
      partialOptionsRows.delete(eventData.agreementId)
      flushedOptionsAgreements.add(eventData.agreementId)
    }
  }
}

const autoPopulateOptionYear = (option, metrics) => {
  if (!option.optionYear && option.optionStartDate && option.optionEndDate) {
    const { optionStartDate, optionEndDate } = option
    metrics.counter('auto-populated-option-year')
    return new Date(optionEndDate).getFullYear() - new Date(optionStartDate).getFullYear()
  }
  return valueOrEmptyString(option.optionYear)
}

const isOptionsRowComplete = (row) => {
  return !row.some((value, index) => {
    if (index === OPTION_PARCEL_REF_INDEX || index === OPTION_PARCEL_SIZE_INDEX) {
      return false
    }
    return value === ''
  })
}

const writeClaimStatusEvent = (targets, eventData) => {
  // Write to transactional CSV
  targets['transactional'].stringifier.write([
    eventData.claimId,
    eventData.claimStatus,
    eventData.claimReceiptDate,
    eventData.userId ?? '' //there is no user id as it stands, this is a wider outstanding issue
  ])
}

const writeApplicationStatusEvent = (targets, eventData) => {
  const appStatusEventAppTypes = config.get('processing.applicationStatusEvent.applicationTypes')
  if (appStatusEventAppTypes.includes(eventData.applicationType)) {
    // Write to transactional CSV
    targets['transactional'].stringifier.write([
      eventData.applicationId,
      eventData.applicationStatus,
      eventData.statusDate,
      eventData.userId ?? '' //there is no user id as it stands, this is a wider outstanding issue
    ])
  }
}

const writeAgreementStatusEvent = (
  targets,
  eventData,
  agreementRows,
  partialOptionsRows,
  flushedOptionsAgreements,
  metrics
) => {
  // Write to transactional CSV
  targets['transactional'].stringifier.write([
    eventData.agreementId,
    eventData.agreementStatus,
    eventData.statusDate,
    eventData.userId ?? ''
  ])

  if (agreementRows.has(eventData.agreementId)) {
    const agreementRowData = agreementRows.get(eventData.agreementId)
    if (eventData.agreementStatus) {
      agreementRowData[AGREEMENT_STATUS_INDEX] = eventData.agreementStatus
    }
    if (eventData.agreementStartDate) {
      agreementRowData[AGREEMENT_STARTDATE_INDEX] = eventData.agreementStartDate
    }
    if (eventData.agreementEndDate) {
      agreementRowData[AGREEMENT_ENDDATE_INDEX] = eventData.agreementEndDate
    }
    if (eventData.agreementValue) {
      agreementRowData[AGREEMENT_VALUE_INDEX] = eventData.agreementValue
    }
    agreementRows.set(eventData.agreementId, agreementRowData)
  }

  writeOrHoldBackOptionsRows(eventData, targets, partialOptionsRows, flushedOptionsAgreements, metrics)
}

const writeClaimSubmittedEvent = (targets, eventData) => {
  targets['claims'].stringifier.write([
    eventData.sbi,
    eventData.agreementId,
    eventData.claimId,
    eventData.claimStatus,
    valueOrEmptyString(eventData.claimReceiptDate),
    valueOrEmptyString(eventData.claimPaidDate), //currently this will always be blank
    valueOrEmptyString(eventData.claimValue)
  ])
}

const writeApplicationCreatedEvent = ({ targets, eventData }) => {
  if (eventData.applicationType === 'water-management') {
    const row = processWaterManagementApplication(eventData)
    targets['water-management-applications'].stringifier.write(row)
  }
}
