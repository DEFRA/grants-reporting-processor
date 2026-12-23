import { valueOrEmptyString, wrapValueWithComma } from '../common/helpers/utils.js'

export const handleOptionalAnswerColumn = (column, eventData) => {
  const value = eventData[column]
  return valueOrEmptyString(value)
}

export const handleBusinessNameColumn = (column, eventData) => {
  const business = eventData.applicationPayload?.applicant?.business || {}
  return valueOrEmptyString(business[column])
}

export function handleOtherColumns(column, eventData) {
  const payload = eventData.applicationPayload

  const pattern = /^reservoir\d/i

  if (pattern.test(column)) {
    return handleReservoirDetailColumn(payload.reservoirs ?? [], column)
  }
  const value = payload[column]
  if (Array.isArray(value)) {
    return value.map((v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : v)).join('|')
  }
  if (typeof value === 'object' && value !== null) {
    return `"${JSON.stringify(value).replaceAll('"', '""')}"`
  }
  return wrapValueWithComma(value)
}

function handleReservoirDetailColumn(reservoirsArray, column) {
  const reservoirIndex = Number.parseInt(column.match(/\d+/)[0], 10) - 1
  const reservoir = reservoirsArray[reservoirIndex] || {}

  if (column.endsWith('Cost')) {
    return valueOrEmptyString(reservoir.cost)
  } else if (column.endsWith('HighCostPerUnit')) {
    return valueOrEmptyString(reservoir.reservoirHighCostPerUnit)
  } else if (column.endsWith('LowCostPerUnit')) {
    return valueOrEmptyString(reservoir.reservoirLowCostPerUnit)
  } else if (column.endsWith('Name')) {
    return wrapValueWithComma(reservoir.name)
  } else if (column.endsWith('Type')) {
    return valueOrEmptyString(reservoir.type)
  } else if (column.endsWith('Size')) {
    return valueOrEmptyString(reservoir.size)
  } else {
    return ''
  }
}
