import { APPLICATION_CREATED } from '@defra/grants-reporting-publisher/constants'

export const valueOrEmptyString = (value) => {
  return value ?? ''
}

export const wrapValueWithComma = (value) => {
  if (typeof value === 'boolean') {
    return String(value)
  }
  const valueOrBlank = valueOrEmptyString(value)
  if (typeof valueOrBlank === 'string') {
    return valueOrBlank.includes(',') ? `"${valueOrBlank}"` : valueOrBlank
  } else {
    return valueOrBlank
  }
}

// Will read from datastore once happy with CSV output
export const customProcessors = [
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
