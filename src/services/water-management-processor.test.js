import { describe, it, expect } from 'vitest'
import {
  processWaterManagementApplication,
  WATER_MANAGEMENT_COLUMNS,
  handleOptionalAnswerColumn,
  handleBusinessNameColumn,
  handleOtherColumns
} from './water-management-processor.js'

describe('water-management-processor', () => {
  const eventData = {
    eventType: 'APPLICATION_CREATED',
    sbi: '800000002',
    crn: '9000000005',
    applicationId: 'wmg-6bd-ct2',
    applicationReceiptDate: '2026-11-24T16:40:49.270Z',
    applicantName: 'Matilda Test-Stanhope',
    applicationPayload: {
      projectLocatedDescription: 'BB7, Ribble Valley',
      itemsPlanningToInstall: ['RESERVOIR'],
      reservoirItems: [
        {
          reservoirItemWhatTypeOfReservoir: 'clay',
          reservoirItemHowMuchWater: 62000
        }
      ],
      applicant: {
        business: {
          name: 'Test Bracken Edge Farm',
          address: {
            postalCode: 'ZZ20 1ZZ'
          }
        }
      },
      totalScore: 50,
      scarcityScore: 25,
      sectorScore: 20,
      collaborationScore: 0,
      planningAbstractionScore: 5,
      estimatedMaxGrant: 82800
    }
  }

  it('should have the correct number of columns defined', () => {
    expect(WATER_MANAGEMENT_COLUMNS).toHaveLength(86)
  })

  it('should process a valid water management application event', () => {
    const result = processWaterManagementApplication(eventData)

    expect(result).toHaveLength(WATER_MANAGEMENT_COLUMNS.length)

    // Verify key fields
    expect(result[0]).toBe('wmg-6bd-ct2') // ApplicationId
    expect(result[1]).toBe('2026-11-24T16:40:49.270Z') // ReceiptDate
    expect(result[2]).toBe('800000002') // SBI
    expect(result[3]).toBe('Test Bracken Edge Farm') // BusinessName
    expect(result[4]).toBe('Matilda Test-Stanhope') // ApplicantFullName
    expect(result[5]).toBe('9000000005') // CRN

    // Verify special formatting for projectLocatedDescription (index 13)
    expect(result[13]).toBe('"BB7, Ribble Valley"')

    // Verify item mapping (index 32 for itemsPlanningToInstall)
    expect(result[32]).toBe('RESERVOIR')

    // Verify scores
    expect(result[37]).toBe(50) // totalScore
    expect(result[38]).toBe(20) // sectorScore
    expect(result[39]).toBe(25) // scarcityScore
    expect(result[40]).toBe(0) // collaborationScore
    expect(result[41]).toBe(5) // planningAbstractionScore

    // Verify grant
    expect(result[81]).toBe(82800) // estimatedMaxGrant
  })

  it('should handle missing payload fields gracefully', () => {
    const minimalEvent = {
      applicationId: 'min-123',
      applicationPayload: {}
    }

    const result = processWaterManagementApplication(minimalEvent)
    expect(result[0]).toBe('min-123')
    expect(result[3]).toBe('') // BusinessName
  })

  it('should correctly map reservoir details using handleReservoirDetailColumn', () => {
    const eventWithReservoirs = {
      applicationPayload: {
        reservoirs: [
          {
            name: 'Reservoir A',
            type: 'Concrete',
            size: 50000,
            reservoirHighCostPerUnit: 10,
            reservoirLowCostPerUnit: 5,
            cost: 100000
          }
        ]
      }
    }

    const result = processWaterManagementApplication(eventWithReservoirs)

    // reservoir1Name is index 42
    expect(result[42]).toBe('Reservoir A')
    // reservoir1Type is index 43
    expect(result[43]).toBe('Concrete')
    // reservoir1Size is index 44
    expect(result[44]).toBe(50000)
    // reservoir1HighCostPerUnit is index 45
    expect(result[45]).toBe(10)
    // reservoir1LowCostPerUnit is index 46
    expect(result[46]).toBe(5)
    // reservoir1Cost is index 47
    expect(result[47]).toBe(100000)

    // reservoir2Name is index 48, should be empty
    expect(result[48]).toBe('')

    // Test unexpected column pattern with handleOtherColumns
    // We need to call handleOtherColumns with something that starts with reservoir but doesn't end with known suffix
    // but handleOtherColumns calls handleReservoirDetailColumn which has the switch
    expect(handleOtherColumns('reservoir1Unknown', eventWithReservoirs)).toBe('')
  })

  it('should wrap values containing commas in double quotes', () => {
    const eventWithCommas = {
      applicationPayload: {
        reservoirs: [{ name: 'Main, North' }]
      }
    }

    const result = processWaterManagementApplication(eventWithCommas)
    expect(result[42]).toBe('"Main, North"')
  })

  describe('handleOptionalAnswerColumn', () => {
    it('should return the value from eventData if present', () => {
      const data = { myCol: 'some value' }
      expect(handleOptionalAnswerColumn('myCol', data)).toBe('some value')
    })

    it('should return an empty string if value is missing', () => {
      const data = {}
      expect(handleOptionalAnswerColumn('myCol', data)).toBe('')
    })
  })

  describe('handleBusinessNameColumn', () => {
    it('should return business property if present', () => {
      const data = {
        applicationPayload: {
          applicant: {
            business: {
              name: 'My Business'
            }
          }
        }
      }
      expect(handleBusinessNameColumn('name', data)).toBe('My Business')
    })

    it('should return empty string if business or property is missing', () => {
      expect(handleBusinessNameColumn('name', {})).toBe('')
      expect(handleBusinessNameColumn('name', { applicationPayload: {} })).toBe('')
    })
  })

  describe('handleOtherColumns', () => {
    it('should handle array of objects by stringifying them and joining with pipe', () => {
      const data = {
        applicationPayload: {
          myCol: [{ a: 1 }, { b: 2 }]
        }
      }
      expect(handleOtherColumns('myCol', data)).toBe('{"a":1}|{"b":2}')
    })

    it('should handle simple arrays by joining with pipe', () => {
      const data = {
        applicationPayload: {
          myCol: ['a', 'b']
        }
      }
      expect(handleOtherColumns('myCol', data)).toBe('a|b')
    })

    it('should handle objects by stringifying and escaping double quotes', () => {
      const data = {
        applicationPayload: {
          myCol: { key: 'value "with quotes"' }
        }
      }
      const expected = '"' + JSON.stringify(data.applicationPayload.myCol).replaceAll('"', '""') + '"'
      expect(handleOtherColumns('myCol', data)).toBe(expected)
    })

    it('should handle null values in arrays', () => {
      const data = {
        applicationPayload: {
          myCol: ['a', null]
        }
      }
      expect(handleOtherColumns('myCol', data)).toBe('a|')
    })

    it('should wrap string values containing commas', () => {
      const data = {
        applicationPayload: {
          myCol: 'value, with comma'
        }
      }
      expect(handleOtherColumns('myCol', data)).toBe('"value, with comma"')
    })

    it('should return empty string for undefined values', () => {
      const data = { applicationPayload: {} }
      expect(handleOtherColumns('missing', data)).toBe('')
    })
  })
})
