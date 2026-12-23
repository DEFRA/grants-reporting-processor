import { describe, it, expect } from 'vitest'
import {
  handleOptionalAnswerColumn,
  handleBusinessNameColumn,
  handleOtherColumns
} from './water-management-processor.js'

describe('water-management-processor', () => {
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
