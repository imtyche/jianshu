import type { SwaggerDoc, ApiEndpoint, Schema, Parameter, Operation } from '../types/swagger'

export function parseSwaggerDoc(doc: SwaggerDoc): ApiEndpoint[] {
  const endpoints: ApiEndpoint[] = []
  const paths = doc.paths || {}

  for (const [path, pathItem] of Object.entries(paths)) {
    const methods = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'] as const
    for (const method of methods) {
      const operation = pathItem[method] as Operation | undefined
      if (!operation) continue

      const pathParams = pathItem.parameters || []
      const opParams = operation.parameters || []
      const allParams = [...pathParams, ...opParams]

      endpoints.push({
        id: `${method.toUpperCase()}-${path}`,
        method: method.toUpperCase(),
        path,
        summary: operation.summary || operation.operationId || `${method.toUpperCase()} ${path}`,
        description: operation.description,
        tags: operation.tags || ['default'],
        operation,
        parameters: allParams as Parameter[],
      })
    }
  }

  return endpoints
}

export function getBaseUrl(doc: SwaggerDoc, overrideUrl?: string): string {
  if (overrideUrl) {
    try {
      const u = new URL(overrideUrl)
      // If the override is the api-docs url, strip the docs path
      if (u.pathname.includes('/api-docs') || u.pathname.includes('/swagger')) {
        return `${u.protocol}//${u.host}`
      }
      return overrideUrl.replace(/\/$/, '')
    } catch {
      return overrideUrl
    }
  }

  if (doc.openapi && doc.servers && doc.servers.length > 0) {
    return doc.servers[0].url.replace(/\/$/, '')
  }

  if (doc.swagger) {
    const scheme = (doc.schemes && doc.schemes[0]) || 'http'
    const host = doc.host || 'localhost'
    const basePath = doc.basePath || ''
    return `${scheme}://${host}${basePath}`.replace(/\/$/, '')
  }

  return ''
}

export function resolveRef(ref: string, doc: SwaggerDoc): Schema | null {
  if (!ref.startsWith('#/')) return null
  const parts = ref.slice(2).split('/')
  let current: any = doc
  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = current[part]
    } else {
      return null
    }
  }
  return current as Schema
}

export function resolveSchema(schema: Schema | undefined, doc: SwaggerDoc, depth = 0): Schema {
  if (!schema || depth > 10) return { type: 'object' }
  if (schema.$ref) {
    const resolved = resolveRef(schema.$ref, doc)
    if (resolved) return resolveSchema(resolved, doc, depth + 1)
  }
  if (schema.allOf && schema.allOf.length > 0) {
    const merged: Schema = { type: 'object', properties: {}, required: [] }
    for (const s of schema.allOf) {
      const r = resolveSchema(s, doc, depth + 1)
      if (r.properties) Object.assign(merged.properties!, r.properties)
      if (r.required) merged.required!.push(...r.required)
    }
    return merged
  }
  const result = { ...schema }
  if (result.properties) {
    const props: Record<string, Schema> = {}
    for (const [k, v] of Object.entries(result.properties)) {
      props[k] = resolveSchema(v, doc, depth + 1)
    }
    result.properties = props
  }
  if (result.items) {
    result.items = resolveSchema(result.items, doc, depth + 1)
  }
  return result
}

export function generateExampleFromSchema(schema: Schema | undefined, doc: SwaggerDoc, depth = 0): any {
  if (!schema || depth > 8) return null
  const resolved = resolveSchema(schema, doc, depth)

  if (resolved.example !== undefined) return resolved.example
  if (resolved.default !== undefined) return resolved.default

  if (resolved.enum && resolved.enum.length > 0) return resolved.enum[0]

  switch (resolved.type) {
    case 'string':
      if (resolved.format === 'date-time') return new Date().toISOString()
      if (resolved.format === 'date') return new Date().toISOString().slice(0, 10)
      if (resolved.format === 'email') return 'user@example.com'
      if (resolved.format === 'uuid') return '00000000-0000-0000-0000-000000000000'
      return 'string'
    case 'integer':
    case 'number':
      return 0
    case 'boolean':
      return false
    case 'array':
      return [generateExampleFromSchema(resolved.items, doc, depth + 1)]
    case 'object':
    default:
      if (resolved.properties) {
        const obj: Record<string, any> = {}
        for (const [key, prop] of Object.entries(resolved.properties)) {
          // Generate example fields
          obj[key] = generateExampleFromSchema(prop, doc, depth + 1)
        }
        return obj
      }
      if (resolved.additionalProperties) {
        return {}
      }
      return {}
  }
}

export function extractRequestBodySchema(operation: Operation, doc: SwaggerDoc): Schema | null {
  // OpenAPI 3
  if (operation.requestBody?.content) {
    const content = operation.requestBody.content
    const jsonContent =
      content['application/json'] ||
      content['application/*+json'] ||
      content['*/*'] ||
      Object.values(content)[0]
    if (jsonContent?.schema) {
      return resolveSchema(jsonContent.schema, doc)
    }
  }

  // Swagger 2 body parameter
  const bodyParam = operation.parameters?.find((p) => p.in === 'body')
  if (bodyParam?.schema) {
    return resolveSchema(bodyParam.schema, doc)
  }

  return null
}

export function extractBodyExample(operation: Operation, doc: SwaggerDoc): any {
  // OpenAPI 3 example
  if (operation.requestBody?.content) {
    const content = operation.requestBody.content
    const jsonContent =
      content['application/json'] ||
      content['application/*+json'] ||
      Object.values(content)[0]
    if (jsonContent?.example !== undefined) return jsonContent.example
    if (jsonContent?.schema) {
      return generateExampleFromSchema(jsonContent.schema, doc)
    }
  }

  // Swagger 2
  const bodyParam = operation.parameters?.find((p) => p.in === 'body')
  if (bodyParam?.schema) {
    return generateExampleFromSchema(bodyParam.schema, doc)
  }

  return null
}

export function getSchemaFields(schema: Schema | null | undefined, doc: SwaggerDoc, prefix = ''): Array<{
  name: string
  type: string
  required: boolean
  description?: string
  path: string
}> {
  if (!schema) return []
  const resolved = resolveSchema(schema, doc)
  const fields: Array<{ name: string; type: string; required: boolean; description?: string; path: string }> = []

  if (resolved.properties) {
    const requiredSet = new Set(resolved.required || [])
    for (const [key, prop] of Object.entries(resolved.properties)) {
      const fullPath = prefix ? `${prefix}.${key}` : key
      const propResolved = resolveSchema(prop, doc)
      let typeStr = propResolved.type || 'object'
      if (propResolved.format) typeStr += ` (${propResolved.format})`
      if (propResolved.enum) typeStr = `enum: ${propResolved.enum.join(' | ')}`
      if (propResolved.type === 'array' && propResolved.items) {
        const itemType = propResolved.items.type || (propResolved.items.$ref ? 'object' : 'any')
        typeStr = `array<${itemType}>`
      }

      fields.push({
        name: key,
        type: typeStr,
        required: requiredSet.has(key),
        description: propResolved.description,
        path: fullPath,
      })

      if (propResolved.type === 'object' && propResolved.properties) {
        fields.push(...getSchemaFields(propResolved, doc, fullPath))
      }
    }
  }

  return fields
}

export function groupEndpointsByTag(endpoints: ApiEndpoint[]): Record<string, ApiEndpoint[]> {
  const groups: Record<string, ApiEndpoint[]> = {}
  for (const ep of endpoints) {
    const tag = ep.tags[0] || 'default'
    if (!groups[tag]) groups[tag] = []
    groups[tag].push(ep)
  }
  // Sort tags
  return Object.fromEntries(
    Object.entries(groups).sort(([a], [b]) => a.localeCompare(b))
  )
}

export function methodColor(method: string): string {
  const colors: Record<string, string> = {
    GET: '#61affe',
    POST: '#49cc90',
    PUT: '#fca130',
    DELETE: '#f93e3e',
    PATCH: '#50e3c2',
    HEAD: '#9012fe',
    OPTIONS: '#0d5aa7',
  }
  return colors[method.toUpperCase()] || '#666'
}
