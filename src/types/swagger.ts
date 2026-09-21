export interface SwaggerDoc {
  openapi?: string
  swagger?: string
  info: {
    title: string
    version: string
    description?: string
  }
  servers?: Array<{ url: string; description?: string }>
  host?: string
  basePath?: string
  schemes?: string[]
  paths: Record<string, PathItem>
  components?: {
    schemas?: Record<string, Schema>
    securitySchemes?: Record<string, any>
  }
  definitions?: Record<string, Schema>
  securityDefinitions?: Record<string, any>
}

export interface PathItem {
  get?: Operation
  post?: Operation
  put?: Operation
  delete?: Operation
  patch?: Operation
  head?: Operation
  options?: Operation
  parameters?: Parameter[]
}

export interface Operation {
  tags?: string[]
  summary?: string
  description?: string
  operationId?: string
  parameters?: Parameter[]
  requestBody?: RequestBody
  responses?: Record<string, any>
  consumes?: string[]
  produces?: string[]
  security?: any[]
}

export interface Parameter {
  name: string
  in: 'query' | 'header' | 'path' | 'cookie' | 'body' | 'formData'
  description?: string
  required?: boolean
  schema?: Schema
  type?: string
  format?: string
  items?: Schema
  enum?: any[]
  default?: any
  example?: any
}

export interface RequestBody {
  description?: string
  required?: boolean
  content?: Record<string, { schema?: Schema; example?: any }>
}

export interface Schema {
  type?: string
  format?: string
  properties?: Record<string, Schema>
  items?: Schema
  required?: string[]
  enum?: any[]
  example?: any
  default?: any
  description?: string
  $ref?: string
  allOf?: Schema[]
  oneOf?: Schema[]
  anyOf?: Schema[]
  additionalProperties?: boolean | Schema
  nullable?: boolean
}

export interface ApiEndpoint {
  id: string
  method: string
  path: string
  summary: string
  description?: string
  tags: string[]
  operation: Operation
  parameters: Parameter[]
}

export interface GlobalHeader {
  key: string
  value: string
  enabled: boolean
}

export interface RequestParam {
  name: string
  in: string
  value: any
  required: boolean
  type?: string
  description?: string
  schema?: Schema
}
