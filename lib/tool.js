/**
 * Dependency-free `defineTool` equivalent for dsh 0.2.x.
 *
 * The official helper lives in `@deepseek-ai/dsh-tools`, which is only
 * resolvable from inside a booted profile (pnpm hoists it into the profile's
 * node_modules). Importing it from a plugin can fail purely because of the
 * installer's hoisting layout, so this module reproduces the registry-ready
 * definition shape with plain JavaScript, matching the shape emitted by
 * dsh-tools' `defineTool` (name / description / parameters / output / execute).
 *
 * Author-facing parameter spec = property name -> schema node, where
 * requiredness is a per-property `required: true` annotation (not a sibling
 * `required` array). Verified against the local `dsh-plugin-comfyui` plugin.
 */
const SCALAR_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null'])

/** @returns {object} raw JSON Schema node */
function toJsonSchema(spec, path) {
  if (spec === null || typeof spec !== 'object') {
    throw new Error(`invalid schema at ${path}: expected an object`)
  }
  const out = {}
  if (typeof spec.description === 'string') out.description = spec.description
  if (Array.isArray(spec.enum)) out.enum = [...spec.enum]
  if ('const' in spec) out.const = spec.const

  const type = spec.type
  if (type === 'json') return out
  if (SCALAR_TYPES.has(type)) {
    out.type = type
    return out
  }
  if (type === 'array') {
    out.type = 'array'
    if (spec.items !== undefined) out.items = toJsonSchema(spec.items, `${path}[]`)
    return out
  }
  if (type === 'object') {
    const compiled = toPropertyMap(spec.properties ?? {}, path)
    out.type = 'object'
    out.properties = compiled.properties
    if (compiled.required !== undefined) out.required = compiled.required
    out.additionalProperties = spec.additionalProperties ?? false
    return out
  }
  throw new Error(`invalid schema at ${path}: unsupported type ${JSON.stringify(type)}`)
}

/** @returns {{properties: object, required?: string[]}} */
function toPropertyMap(spec, path) {
  const properties = {}
  const required = []
  for (const key of Object.keys(spec)) {
    const node = spec[key] ?? {}
    const { required: isRequired, ...authorNode } = node
    properties[key] = toJsonSchema(authorNode, `${path}.${key}`)
    if (isRequired === true) required.push(key)
  }
  return required.length > 0 ? { properties, required } : { properties }
}

/** @returns {string[]} violations; empty means valid */
function validate(spec, args) {
  const violations = []
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return ['<root>: expected an object']
  }
  for (const key of Object.keys(spec)) {
    const node = spec[key] ?? {}
    const value = args[key]
    if (value === undefined || value === null) {
      if (node.required === true) violations.push(`${key}: required`)
      continue
    }
    if (node.type === 'string' && typeof value !== 'string') violations.push(`${key}: expected a string`)
    else if ((node.type === 'number' || node.type === 'integer') && typeof value !== 'number') violations.push(`${key}: expected a number`)
    else if (node.type === 'boolean' && typeof value !== 'boolean') violations.push(`${key}: expected a boolean`)
    else if (node.type === 'array' && !Array.isArray(value)) violations.push(`${key}: expected an array`)
    if (Array.isArray(node.enum) && !node.enum.includes(value)) {
      violations.push(`${key}: expected one of ${node.enum.map((v) => JSON.stringify(v)).join(', ')}`)
    }
  }
  return violations
}

/** @returns {object} definition accepted by ctx.tools.register */
export function defineTool(options) {
  const { name, description, parameters, output, timeoutMs, isConcurrencySafe, execute } = options
  if (typeof name !== 'string' || name.length === 0) throw new Error('defineTool: name is required')
  if (typeof execute !== 'function') throw new Error(`defineTool(${name}): execute is required`)
  if (output === undefined || typeof output.render !== 'function') {
    throw new Error(`defineTool(${name}): output.render is required`)
  }
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new Error(`defineTool(${name}): timeoutMs must be a positive finite number`)
  }

  const compiled = toPropertyMap(parameters ?? {}, 'parameters')
  const compiledParameters = { type: 'object', properties: compiled.properties }
  if (compiled.required !== undefined) compiledParameters.required = compiled.required

  const tool = {
    name,
    description,
    parameters: compiledParameters,
    output: {
      schema: toJsonSchema(output.schema, 'output.schema'),
      render: (args, value) => output.render(args, value),
    },
    async execute(args, exec) {
      const violations = validate(parameters ?? {}, args)
      if (violations.length > 0) throw new Error(`invalid arguments: ${violations.join('; ')}`)
      return execute(args, exec)
    },
  }
  if (timeoutMs !== undefined) tool.timeoutMs = timeoutMs
  if (isConcurrencySafe !== undefined) tool.isConcurrencySafe = (args) => isConcurrencySafe(args)
  return tool
}
