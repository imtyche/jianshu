<script setup lang="ts">
import { ref, computed, watch, h, onMounted } from 'vue'
import {
  Layout, Menu, Input, Button, Upload, Modal, Form, message, Spin, Empty,
  Tag, Space, Divider, Card, Tabs, Table, Switch, Alert, Select, Popconfirm,
  Tooltip, ConfigProvider, theme as antTheme,
} from 'ant-design-vue'
import {
  ApiOutlined, LinkOutlined, SettingOutlined, SearchOutlined,
  SendOutlined, PlusOutlined, DeleteOutlined, CopyOutlined, ClearOutlined,
  MenuFoldOutlined, MenuUnfoldOutlined, GlobalOutlined, FileTextOutlined,
  CodeOutlined, EditOutlined, EnvironmentOutlined, BulbOutlined, BulbFilled,
} from '@ant-design/icons-vue'
import axios from 'axios'
import type { SwaggerDoc, ApiEndpoint, GlobalHeader, RequestParam } from './types/swagger'
import {
  parseSwaggerDoc, extractRequestBodySchema, extractBodyExample,
  getSchemaFields, groupEndpointsByTag, methodColor,
} from './utils/swaggerParser'
import zhCN from 'ant-design-vue/es/locale/zh_CN'

const { Header, Sider, Content } = Layout
const { TextArea } = Input
const { TabPane } = Tabs
const { darkAlgorithm, defaultAlgorithm } = antTheme

// ========== 主题 ==========
const isDark = ref(localStorage.getItem('swagger_theme') === 'dark')
const isPulling = ref(false)

function toggleTheme() {
  if (isPulling.value) return
  isPulling.value = true
  // 拉线到底时再切换主题，模拟拉灯泡线
  setTimeout(() => {
    isDark.value = !isDark.value 
    localStorage.setItem('swagger_theme', isDark.value ? 'dark' : 'light')
  }, 180)
  setTimeout(() => {
    isPulling.value = false
  }, 420)
}
const themeConfig = computed(() => ({
  algorithm: isDark.value ? darkAlgorithm : defaultAlgorithm,
  token: { colorPrimary: '#1677ff', borderRadius: 6 },
}))

// ========== 数据模型 ==========
interface EnvItem {
  id: string
  name: string
  baseUrl: string // e.g. http://194.1.1.246:1210/v1
  headers: GlobalHeader[] // 每个环境独立的全局 Header
}

interface DocItem {
  id: string
  name: string
  envId: string
  source: string
  sourceType: 'url' | 'file'
  serviceName: string // e.g. auth
  doc: SwaggerDoc
  endpoints: ApiEndpoint[]
}

const STORAGE_KEY = 'swagger_debugger_data'

function makeId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function defaultHeaders(): GlobalHeader[] {
  return [
    { key: 'Content-Type', value: 'application/json', enabled: true },
    { key: 'Authorization', value: '', enabled: false },
  ]
}


function getHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/** 从文档 URL 提取服务名：.../v1/auth/v3/api-docs → auth */
function extractServiceName(docUrl: string, envBase: string): string {
  try {
    const doc = new URL(docUrl)
    const env = new URL(envBase.endsWith('/') ? envBase : envBase + '/')
    // pathname after env pathname
    let rest = doc.pathname
    if (rest.startsWith(env.pathname.replace(/\/$/, '') || '/')) {
      rest = rest.slice(env.pathname.replace(/\/$/, '').length)
    }
    rest = rest.replace(/^\//, '')
    // rest like: auth/v3/api-docs or auth/v2/api-docs
    const parts = rest.split('/').filter(Boolean)
    if (parts.length >= 1) return parts[0]
    return ''
  } catch {
    return ''
  }
}

/** 请求最终 Base = env.baseUrl + / + serviceName */
function buildRequestBase(env: EnvItem, serviceName: string): string {
  const base = env.baseUrl.replace(/\/$/, '')
  if (!serviceName) return base
  return `${base}/${serviceName}`
}

// ========== 状态 ==========
const environments = ref<EnvItem[]>([])
const documents = ref<DocItem[]>([])
const activeEnvId = ref<string | null>(null)
const activeDocId = ref<string | null>(null)

const collapsed = ref(false)
const loading = ref(false)
const searchKeyword = ref('')
const selectedEndpointId = ref<string | null>(null)

const showEnvModal = ref(false)
const envModalTab = ref<'manual' | 'json'>('manual')
const showImportModal = ref(false)
const showHeaderModal = ref(false)
const showRenameModal = ref(false)
const editingEnvId = ref<string | null>(null)
const envFormName = ref('')
const envFormUrl = ref('http://194.1.1.246:1210/v1')
const importUrl = ref('')
const importName = ref('')
const importType = ref<'url' | 'file'>('url')
const renameValue = ref('')
const renameTarget = ref<'env' | 'doc'>('doc')

const pathParams = ref<RequestParam[]>([])
const queryParams = ref<RequestParam[]>([])
const headerParams = ref<RequestParam[]>([])
const bodyJson = ref('')
const bodyFields = ref<Array<{ name: string; type: string; required: boolean; description?: string; path: string }>>([])
const responseData = ref<any>(null)
const responseStatus = ref<number | null>(null)
const responseTime = ref<number | null>(null)
const sending = ref(false)
const activeTab = ref('params')

// ========== 计算属性 ==========
const activeEnv = computed(() => environments.value.find(e => e.id === activeEnvId.value) || null)
const docsInEnv = computed(() => documents.value.filter(d => d.envId === activeEnvId.value))
const activeDoc = computed(() => documents.value.find(d => d.id === activeDocId.value) || null)
const swaggerDoc = computed(() => activeDoc.value?.doc || null)
const endpoints = computed(() => activeDoc.value?.endpoints || [])

const requestBaseUrl = computed(() => {
  if (!activeEnv.value || !activeDoc.value) return ''
  return buildRequestBase(activeEnv.value, activeDoc.value.serviceName)
})

const ENV_ADD_KEY = '__add_env__'
const DOC_ADD_KEY = '__add_doc__'

const envSelectOptions = computed(() => [
  ...environments.value.map(e => ({ value: e.id, label: e.name, title: e.baseUrl })),
  { value: ENV_ADD_KEY, label: '+ 添加环境' },
])
const docSelectOptions = computed(() => [
  ...docsInEnv.value.map(d => ({
    value: d.id,
    label: d.name,
    title: d.source,
  })),
  { value: DOC_ADD_KEY, label: '+ 导入文档', disabled: !activeEnvId.value },
])

const selectedEndpoint = computed(() =>
    endpoints.value.find(e => e.id === selectedEndpointId.value) || null
)

const filteredGroups = computed(() => {
  const groups = groupEndpointsByTag(endpoints.value)
  if (!searchKeyword.value.trim()) return groups
  const kw = searchKeyword.value.toLowerCase().trim()
  const result: Record<string, ApiEndpoint[]> = {}
  for (const [tag, eps] of Object.entries(groups)) {
    const filtered = eps.filter(ep =>
        ep.path.toLowerCase().includes(kw) ||
        ep.summary.toLowerCase().includes(kw) ||
        ep.method.toLowerCase().includes(kw) ||
        (ep.description || '').toLowerCase().includes(kw) ||
        tag.toLowerCase().includes(kw)
    )
    if (filtered.length) result[tag] = filtered
  }
  return result
})

const menuItems = computed(() => {
  const items: any[] = []
  for (const [tag, eps] of Object.entries(filteredGroups.value)) {
    items.push({
      key: `tag-${tag}`,
      label: tag,
      type: 'group',
      children: eps.map(ep => ({
        key: ep.id,
        label: h('span', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          h(Tag, { color: methodColor(ep.method), style: { margin: 0, minWidth: '52px', textAlign: 'center', fontSize: '11px' } }, () => ep.method),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: ep.path }, ep.path),
        ]),
        title: `${ep.method} ${ep.path}`,
      })),
    })
  }
  return items
})

// ========== 持久化 ==========
function saveData() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      environments: environments.value,
      documents: documents.value.map(d => ({
        ...d,
        // 不存完整 doc 太大，重新加载时再拉；这里仍存以便离线
        doc: d.doc,
      })),
      activeEnvId: activeEnvId.value,
      activeDocId: activeDocId.value,
    }))
  } catch { /* quota */ }
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const data = JSON.parse(raw)
    if (Array.isArray(data.environments)) {
      environments.value = data.environments.map((e: any) => ({
        ...e,
        headers: Array.isArray(e.headers)
            ? e.headers
            : (Array.isArray(data.globalHeaders) ? JSON.parse(JSON.stringify(data.globalHeaders)) : defaultHeaders()),
      }))
    }
    if (Array.isArray(data.documents)) {
      documents.value = data.documents.map((d: any) => ({
        ...d,
        endpoints: d.doc ? parseSwaggerDoc(d.doc) : (d.endpoints || []),
      }))
    }
    if (data.activeEnvId) activeEnvId.value = data.activeEnvId
    if (data.activeDocId) activeDocId.value = data.activeDocId
  } catch { /* ignore */ }
}

watch([environments, documents, activeEnvId, activeDocId], saveData, { deep: true })

// ========== 环境 ==========
function openAddEnv() {
  editingEnvId.value = null
  envFormName.value = ''
  envFormUrl.value = 'http://194.1.1.246:1210/v1'
  envModalTab.value = 'manual'
  showEnvModal.value = true
}

function openEditEnv() {
  if (!activeEnv.value) return
  editingEnvId.value = activeEnv.value.id
  envFormName.value = activeEnv.value.name
  envFormUrl.value = activeEnv.value.baseUrl
  envModalTab.value = 'manual'
  showEnvModal.value = true
}

function saveEnv() {
  const name = envFormName.value.trim()
  const url = envFormUrl.value.trim().replace(/\/$/, '')
  if (!name) { message.warning('请填写环境名称'); return }
  if (!url) { message.warning('请填写环境地址'); return }
  try { new URL(url) } catch { message.error('环境地址格式不正确'); return }

  if (editingEnvId.value) {
    const env = environments.value.find(e => e.id === editingEnvId.value)
    if (env) {
      env.name = name
      env.baseUrl = url
      message.success('环境已更新')
    }
  } else {
    const item: EnvItem = { id: makeId(), name, baseUrl: url, headers: defaultHeaders() }
    environments.value.push(item)
    activeEnvId.value = item.id
    activeDocId.value = null
    resetRequestForm()
    message.success(`环境「${name}」已添加`)
  }
  showEnvModal.value = false
}


/** 从 JSON 导入环境（含 Header + 文档）
 * 支持单环境对象，或 { environments: [...] } / 数组
 * 文档可内嵌 doc(Swagger)，或仅 source URL（将尝试拉取）
 */
async function importEnvFromJson(data: any): Promise<boolean> {
  const list: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.environments)
          ? data.environments
          : (data && (data.baseUrl || data.name || data.documents) ? [data] : [])

  if (!list.length) {
    message.error('JSON 中未识别到环境数据，请确认格式')
    return false
  }

  let okCount = 0
  let docCount = 0
  let firstEnvId: string | null = null
  let firstDocId: string | null = null

  for (const raw of list) {
    const name = String(raw.name || raw.envName || '').trim() || '导入环境'
    let baseUrl = String(raw.baseUrl || raw.url || raw.base_url || '').trim().replace(/\/$/, '')
    if (!baseUrl) {
      message.warning(`跳过环境「${name}」：缺少 baseUrl`)
      continue
    }
    try { new URL(baseUrl) } catch {
      message.warning(`跳过环境「${name}」：baseUrl 格式不正确`)
      continue
    }

    let headers: GlobalHeader[] = defaultHeaders()
    if (Array.isArray(raw.headers) && raw.headers.length) {
      headers = raw.headers.map((h: any) => ({
        key: String(h.key || h.name || ''),
        value: String(h.value ?? ''),
        enabled: h.enabled !== false,
      })).filter((h: GlobalHeader) => h.key)
      if (!headers.length) headers = defaultHeaders()
    }

    const envId = makeId()
    const envItem: EnvItem = { id: envId, name, baseUrl, headers }
    environments.value.push(envItem)
    if (!firstEnvId) firstEnvId = envId
    okCount++

    const docsRaw = Array.isArray(raw.documents) ? raw.documents : (Array.isArray(raw.docs) ? raw.docs : [])
    for (const d of docsRaw) {
      let swagger: SwaggerDoc | null = null
      const source = String(d.source || d.url || d.apiDocs || '').trim()
      const sourceType: 'url' | 'file' = d.sourceType === 'file' ? 'file' : 'url'
      const serviceName = String(d.serviceName || d.service || '').trim()
          || (source ? extractServiceName(source, baseUrl) : '')
          || String(d.name || '').trim()
          || 'service'

      if (d.doc && (d.doc.paths || d.doc.openapi || d.doc.swagger)) {
        swagger = d.doc as SwaggerDoc
      } else if (source && sourceType === 'url') {
        try {
          const res = await axios.get(source, { timeout: 30000 })
          if (res.data?.paths || res.data?.openapi || res.data?.swagger) {
            swagger = res.data
          }
        } catch (e: any) {
          message.warning(`文档「${d.name || serviceName}」拉取失败: ${e.message || '网络错误'}`)
        }
      }

      if (!swagger) {
        message.warning(`文档「${d.name || serviceName}」无有效 Swagger 内容，已跳过`)
        continue
      }

      const docName = String(d.name || swagger.info?.title || serviceName || '未命名文档').trim()
      const eps = parseSwaggerDoc(swagger)
      const docItem: DocItem = {
        id: makeId(),
        name: docName,
        envId,
        source: source || docName,
        sourceType: source ? sourceType : 'file',
        serviceName,
        doc: swagger,
        endpoints: eps,
      }
      documents.value.push(docItem)
      docCount++
      if (!firstDocId && envId === firstEnvId) firstDocId = docItem.id
    }
  }

  if (!okCount) {
    message.error('没有成功导入任何环境')
    return false
  }

  activeEnvId.value = firstEnvId
  activeDocId.value = firstDocId
  resetRequestForm()
  if (activeDoc.value?.endpoints.length) {
    selectedEndpointId.value = activeDoc.value.endpoints[0].id
  }
  message.success(`已导入 ${okCount} 个环境、${docCount} 个文档`)
  showEnvModal.value = false
  return true
}

function handleEnvJsonUpload(file: File) {
  const reader = new FileReader()
  reader.onload = async (e) => {
    try {
      const data = JSON.parse(e.target?.result as string)
      loading.value = true
      await importEnvFromJson(data)
    } catch (err: any) {
      message.error('JSON 解析失败: ' + (err.message || '格式错误'))
    } finally {
      loading.value = false
    }
  }
  reader.readAsText(file)
  return false
}

function removeEnv(id: string) {
  const idx = environments.value.findIndex(e => e.id === id)
  if (idx < 0) return
  const name = environments.value[idx].name
  // 删除该环境下所有文档
  documents.value = documents.value.filter(d => d.envId !== id)
  environments.value.splice(idx, 1)
  if (activeEnvId.value === id) {
    activeEnvId.value = environments.value[0]?.id || null
    activeDocId.value = docsInEnv.value[0]?.id || null
    resetRequestForm()
  }
  message.success(`已删除环境「${name}」`)
}


function onEnvSelect(v: any) {
  if (v === ENV_ADD_KEY) {
    openAddEnv()
    return
  }
  switchEnv(v)
}

function onDocSelect(v: any) {
  if (v === DOC_ADD_KEY) {
    openImport()
    return
  }
  switchDoc(v)
}

function switchEnv(id: string) {
  if (id === activeEnvId.value) return
  activeEnvId.value = id
  const docs = documents.value.filter(d => d.envId === id)
  activeDocId.value = docs[0]?.id || null
  resetRequestForm()
  if (activeDoc.value?.endpoints.length) {
    selectedEndpointId.value = activeDoc.value.endpoints[0].id
  }
}

// ========== 文档 ==========
function resetRequestForm() {
  pathParams.value = []
  queryParams.value = []
  headerParams.value = []
  bodyJson.value = ''
  bodyFields.value = []
  responseData.value = null
  responseStatus.value = null
  responseTime.value = null
  activeTab.value = 'params'
  selectedEndpointId.value = null
  searchKeyword.value = ''
}

function switchDoc(id: string) {
  if (id === activeDocId.value) return
  activeDocId.value = id
  resetRequestForm()
  if (activeDoc.value?.endpoints.length) {
    selectedEndpointId.value = activeDoc.value.endpoints[0].id
  }
}

function openImport() {
  if (!activeEnv.value) {
    message.warning('请先添加并选择环境')
    return
  }
  importName.value = ''
  importUrl.value = activeEnv.value.baseUrl + '/'
  importType.value = 'url'
  showImportModal.value = true
}

function validateDocUrl(docUrl: string, env: EnvItem): boolean {
  const envHost = getHost(env.baseUrl)
  const docHost = getHost(docUrl)
  if (!envHost || !docHost) return true
  if (envHost !== docHost) {
    Modal.error({
      title: '环境与文档地址不匹配',
      content: `当前环境地址：${env.baseUrl}\n文档地址：${docUrl}\n\n主机不一致（环境：${envHost}，文档：${docHost}），请检查后重新导入。`,
      okText: '知道了',
    })
    return false
  }
  return true
}

function addDocument(data: SwaggerDoc, source: string, sourceType: 'url' | 'file') {
  if (!activeEnv.value) {
    message.error('请先选择环境')
    return false
  }
  if (!data.paths && !data.openapi && !data.swagger) {
    message.error('无效的 Swagger/OpenAPI 文档')
    return false
  }
  if (sourceType === 'url' && !validateDocUrl(source, activeEnv.value)) {
    return false
  }

  let serviceName = ''
  if (sourceType === 'url') {
    serviceName = extractServiceName(source, activeEnv.value.baseUrl)
  } else {
    // 文件导入：尝试从路径猜测，或让用户用名称
    serviceName = importName.value.trim() || data.info?.title || 'service'
  }

  const name = importName.value.trim()
      || data.info?.title
      || serviceName
      || (sourceType === 'file' ? source.replace(/\.json$/i, '') : '未命名文档')

  const eps = parseSwaggerDoc(data)
  const item: DocItem = {
    id: makeId(),
    name,
    envId: activeEnv.value.id,
    source,
    sourceType,
    serviceName,
    doc: data,
    endpoints: eps,
  }
  documents.value.push(item)
  activeDocId.value = item.id
  resetRequestForm()
  if (eps.length) selectedEndpointId.value = eps[0].id
  message.success(`已添加文档「${name}」（服务：${serviceName || '-'}），共 ${eps.length} 个接口`)
  showImportModal.value = false
  importName.value = ''
  return true
}

async function loadFromUrl(url: string) {
  if (!url.trim()) { message.warning('请输入文档地址'); return }
  if (!activeEnv.value) { message.warning('请先选择环境'); return }
  if (!validateDocUrl(url, activeEnv.value)) return

  loading.value = true
  try {
    const res = await axios.get(url, { timeout: 30000 })
    addDocument(res.data, url, 'url')
  } catch (e: any) {
    console.error(e)
    message.error(`加载失败: ${e.message || '网络错误，请检查跨域或URL'}`)
  } finally {
    loading.value = false
  }
}

function handleFileUpload(file: File) {
  const reader = new FileReader()
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target?.result as string)
      addDocument(data, file.name, 'file')
    } catch (err: any) {
      message.error('JSON 解析失败: ' + err.message)
    }
  }
  reader.readAsText(file)
  return false
}

function removeDoc(id: string) {
  const idx = documents.value.findIndex(d => d.id === id)
  if (idx < 0) return
  const name = documents.value[idx].name
  documents.value.splice(idx, 1)
  if (activeDocId.value === id) {
    activeDocId.value = docsInEnv.value[0]?.id || null
    resetRequestForm()
    if (activeDoc.value?.endpoints.length) {
      selectedEndpointId.value = activeDoc.value.endpoints[0].id
    }
  }
  message.success(`已移除文档「${name}」`)
}

function openRenameDoc() {
  if (!activeDoc.value) return
  renameTarget.value = 'doc'
  renameValue.value = activeDoc.value.name
  showRenameModal.value = true
}

function confirmRename() {
  const name = renameValue.value.trim()
  if (!name) { message.warning('名称不能为空'); return }
  if (renameTarget.value === 'doc' && activeDoc.value) {
    activeDoc.value.name = name
  }
  showRenameModal.value = false
  message.success('已重命名')
}

// ========== 接口表单 ==========
function initEndpointForm(ep: ApiEndpoint) {
  if (!swaggerDoc.value) return
  pathParams.value = []
  queryParams.value = []
  headerParams.value = []
  bodyJson.value = ''
  bodyFields.value = []
  responseData.value = null
  responseStatus.value = null
  responseTime.value = null
  activeTab.value = 'params'
  for (const p of ep.parameters || []) {
    const item: RequestParam = {
      name: p.name,
      in: p.in,
      value: p.default ?? p.example ?? (p.in === 'path' ? `{${p.name}}` : ''),
      required: !!p.required,
      type: p.type || p.schema?.type,
      description: p.description,
      schema: p.schema,
    }
    if (p.in === 'path') pathParams.value.push(item)
    else if (p.in === 'query') queryParams.value.push(item)
    else if (p.in === 'header') headerParams.value.push(item)
  }
  const schema = extractRequestBodySchema(ep.operation, swaggerDoc.value)
  if (schema) {
    bodyFields.value = getSchemaFields(schema, swaggerDoc.value)
    const example = extractBodyExample(ep.operation, swaggerDoc.value)
    bodyJson.value = example != null ? JSON.stringify(example, null, 2) : '{\n  \n}'
    activeTab.value = 'body'
  } else if (['POST', 'PUT', 'PATCH'].includes(ep.method)) {
    bodyJson.value = '{\n  \n}'
  }
}

watch(selectedEndpointId, (id) => {
  if (id && selectedEndpoint.value) initEndpointForm(selectedEndpoint.value)
})

async function sendRequest() {
  if (!selectedEndpoint.value || !activeEnv.value || !activeDoc.value) return
  const ep = selectedEndpoint.value
  let url = requestBaseUrl.value.replace(/\/$/, '') + ep.path

  for (const p of pathParams.value) {
    if (p.required && (p.value === undefined || p.value === '')) {
      message.warning(`路径参数 ${p.name} 为必填`)
      return
    }
    url = url.replace(`{${p.name}}`, encodeURIComponent(String(p.value ?? '')))
  }
  const searchParams = new URLSearchParams()
  for (const p of queryParams.value) {
    if (p.value !== undefined && p.value !== '') searchParams.append(p.name, String(p.value))
    else if (p.required) { message.warning(`查询参数 ${p.name} 为必填`); return }
  }
  const qs = searchParams.toString()
  if (qs) url += (url.includes('?') ? '&' : '?') + qs

  const headers: Record<string, string> = {}
  for (const h of (activeEnv.value?.headers || [])) {
    if (h.enabled && h.key && h.value) headers[h.key] = h.value
  }
  for (const p of headerParams.value) {
    if (p.value !== undefined && p.value !== '') headers[p.name] = String(p.value)
  }

  let body: any = undefined
  if (['POST', 'PUT', 'PATCH'].includes(ep.method) && bodyJson.value.trim()) {
    try { body = JSON.parse(bodyJson.value) } catch { message.error('请求体 JSON 格式错误'); return }
  }

  sending.value = true
  responseData.value = null
  responseStatus.value = null
  const start = performance.now()
  try {
    const res = await axios({
      method: ep.method.toLowerCase() as any,
      url,
      headers,
      data: body,
      timeout: 60000,
      validateStatus: () => true,
    })
    responseTime.value = Math.round(performance.now() - start)
    responseStatus.value = res.status
    responseData.value = res.data
    activeTab.value = 'response'
  } catch (e: any) {
    responseTime.value = Math.round(performance.now() - start)
    responseStatus.value = e.response?.status ?? 0
    responseData.value = { error: e.message, details: e.response?.data || null }
    activeTab.value = 'response'
  } finally {
    sending.value = false
  }
}

function addGlobalHeader() {
  if (!activeEnv.value) { message.warning('请先选择环境'); return }
  activeEnv.value.headers.push({ key: '', value: '', enabled: true })
}
function removeGlobalHeader(index: number) {
  if (!activeEnv.value) return
  activeEnv.value.headers.splice(index, 1)
}
function copyResponse() {
  const text = typeof responseData.value === 'string'
      ? responseData.value
      : JSON.stringify(responseData.value, null, 2)

  // 优先使用 Clipboard API
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text)
        .then(() => message.success('已复制到剪贴板'))
        .catch(() => fallbackCopy(text))
  } else {
    fallbackCopy(text)
  }
}

function fallbackCopy(text: string) {
  const textarea = document.createElement('textarea')
  textarea.value = text
  // 防止页面滚动
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)

  textarea.focus()
  textarea.select()
  textarea.setSelectionRange(0, textarea.value.length) // 兼容 iOS

  try {
    const ok = document.execCommand('copy')
    ok ? message.success('已复制到剪贴板') : message.error('复制失败')
  } catch (e) {
    message.error('复制失败')
  } finally {
    document.body.removeChild(textarea)
  }
}
function formatJson() {
  try { bodyJson.value = JSON.stringify(JSON.parse(bodyJson.value), null, 2); message.success('已格式化') }
  catch { message.error('JSON 格式错误，无法格式化') }
}
function clearBody() { bodyJson.value = '{\n  \n}' }
function statusColor(status: number | null) {
  if (!status) return 'default'
  if (status >= 200 && status < 300) return 'success'
  if (status >= 300 && status < 400) return 'warning'
  return 'error'
}

onMounted(() => {
  loadData()
  if (activeDoc.value?.endpoints.length && !selectedEndpointId.value) {
    selectedEndpointId.value = activeDoc.value.endpoints[0].id
  }
})
</script>

<template>
  <ConfigProvider :theme="themeConfig" :locale="zhCN">
    <Layout class="app-layout" :class="{ 'is-dark': isDark }">
      <Sider v-model:collapsed="collapsed" collapsible :trigger="null" width="340" class="app-sider" :theme="isDark ? 'dark' : 'light'">
        <div class="logo">
          <ApiOutlined style="font-size: 22px; color: #1677ff" />
          <span v-if="!collapsed" class="logo-text"> 简枢</span>
        </div>


        <!-- 环境选择 -->
        <div v-if="!collapsed" class="section-block">
          <div class="section-label">当前环境</div>
          <div class="section-row">
            <Select
                :value="activeEnvId ?? undefined"
                :options="envSelectOptions"
                style="flex: 1"
                placeholder="选择或添加环境"
                @change="(v: any) => onEnvSelect(v)"
            />
            <Tooltip title="编辑环境">
              <Button type="text" size="small" :disabled="!activeEnv" @click="openEditEnv"><EditOutlined /></Button>
            </Tooltip>
            <Tooltip title="环境 Header">
              <Button type="text" size="small" :disabled="!activeEnv" @click="showHeaderModal = true"><SettingOutlined /></Button>
            </Tooltip>
            <Popconfirm title="删除环境将同时移除其下所有文档，确定？" ok-text="删除" cancel-text="取消" @confirm="activeEnvId && removeEnv(activeEnvId)">
              <Button type="text" size="small" danger :disabled="!activeEnv"><DeleteOutlined /></Button>
            </Popconfirm>
          </div>
          <div v-if="activeEnv" class="section-hint" :title="activeEnv.baseUrl">{{ activeEnv.baseUrl }}</div>
        </div>

        <!-- 文档选择 -->
        <div v-if="!collapsed && activeEnv" class="section-block">
          <div class="section-label">当前文档</div>
          <div class="section-row">
            <Select
                :value="activeDocId ?? undefined"
                :options="docSelectOptions"
                style="flex: 1"
                placeholder="选择或导入文档"
                @change="(v: any) => onDocSelect(v)"
            />
            <Tooltip title="重命名">
              <Button type="text" size="small" :disabled="!activeDoc" @click="openRenameDoc"><EditOutlined /></Button>
            </Tooltip>
            <Popconfirm title="确定移除当前文档？" ok-text="移除" cancel-text="取消" @confirm="activeDocId && removeDoc(activeDocId)">
              <Button type="text" size="small" danger :disabled="!activeDoc"><DeleteOutlined /></Button>
            </Popconfirm>
          </div>
          <div v-if="activeDoc" class="section-hint">
            服务: {{ activeDoc.serviceName || '-' }} · {{ activeDoc.sourceType === 'url' ? 'URL' : '文件' }}
          </div>
        </div>

        <div v-if="!collapsed && endpoints.length" class="search-box">
          <Input v-model:value="searchKeyword" placeholder="搜索 API 名称 / 路径" allow-clear>
            <template #prefix><SearchOutlined /></template>
          </Input>
        </div>

        <div class="menu-wrapper">
          <Spin :spinning="loading">
            <template v-if="endpoints.length">
              <Menu
                  :selectedKeys="selectedEndpointId ? [selectedEndpointId] : []"
                  mode="inline"
                  :items="menuItems"
                  :theme="isDark ? 'dark' : 'light'"
                  @click="({ key }: any) => { if (typeof key === 'string' && !key.startsWith('tag-')) selectedEndpointId = key }"
                  class="api-menu"
              />
            </template>
            <Empty v-else :description="!activeEnv ? '请先添加环境' : '请导入文档'" style="margin-top: 48px" />
          </Spin>
        </div>
      </Sider>

      <Layout>
        <Header class="app-header">
          <div class="header-left">
            <Button type="text" @click="collapsed = !collapsed">
              <MenuUnfoldOutlined v-if="collapsed" />
              <MenuFoldOutlined v-else />
            </Button>
            <Divider type="vertical" />
            <span class="doc-title" v-if="activeDoc && activeEnv">
              {{ activeEnv.name }} / {{ activeDoc.name }}
              <Tag style="margin-left: 8px">{{ swaggerDoc?.info?.version }}</Tag>
              <Tag v-if="swaggerDoc?.openapi" color="blue">OpenAPI {{ swaggerDoc.openapi }}</Tag>
              <Tag v-else-if="swaggerDoc?.swagger" color="green">Swagger {{ swaggerDoc.swagger }}</Tag>
              <Tag>{{ endpoints.length }} APIs</Tag>
            </span>
            <span v-else class="doc-title muted">请添加环境并导入文档</span>
          </div>
          <div class="header-right">
            <Space>
              <Tooltip :title="isDark ? '拉线 · 切换亮色' : '拉线 · 切换暗色'">
                <Button
                    type="text"
                    class="theme-toggle-btn"
                    :class="{ 'is-pulling': isPulling }"
                    @click="toggleTheme"
                >
                  <span class="bulb-string"></span>
                  <span class="bulb-icon-wrap">
                    <BulbFilled v-if="isDark" class="bulb-icon on" />
                    <BulbOutlined v-else class="bulb-icon off" />
                  </span>
                </Button>
              </Tooltip>
              <Input :value="requestBaseUrl" placeholder="请求 Base URL" style="width: 360px; display: none;" readonly>
                <template #prefix><GlobalOutlined /></template>
              </Input>
            </Space>
          </div>
        </Header>

        <Content class="app-content">
          <template v-if="selectedEndpoint">
            <Card class="endpoint-card" :bordered="false">
              <div class="endpoint-header">
                <Tag :color="methodColor(selectedEndpoint.method)" class="method-tag">{{ selectedEndpoint.method }}</Tag>
                <span class="endpoint-path">{{ selectedEndpoint.path }}</span>
                <span class="endpoint-summary">{{ selectedEndpoint.summary }}</span>
              </div>
              <div class="full-url-hint">
                完整请求: <code>{{ requestBaseUrl }}{{ selectedEndpoint.path }}</code>
              </div>
              <p v-if="selectedEndpoint.description" class="endpoint-desc">{{ selectedEndpoint.description }}</p>

              <Tabs v-model:activeKey="activeTab" class="request-tabs">
                <TabPane key="params" tab="参数">
                  <div v-if="pathParams.length" class="param-section">
                    <h4>路径参数 (Path)</h4>
                    <Table :dataSource="pathParams" :pagination="false" size="small" rowKey="name"
                           :columns="[{ title: '名称', dataIndex: 'name', width: 160 }, { title: '必填', key: 'required', width: 70 }, { title: '值', key: 'value' }, { title: '说明', dataIndex: 'description', ellipsis: true }]">
                      <template #bodyCell="{ column, record }">
                        <template v-if="column.key === 'required'"><Tag :color="record.required ? 'red' : 'default'">{{ record.required ? '是' : '否' }}</Tag></template>
                        <template v-else-if="column.key === 'value'"><Input v-model:value="record.value" :placeholder="record.name" size="small" /></template>
                      </template>
                    </Table>
                  </div>
                  <div v-if="queryParams.length" class="param-section">
                    <h4>查询参数 (Query)</h4>
                    <Table :dataSource="queryParams" :pagination="false" size="small" rowKey="name"
                           :columns="[{ title: '名称', dataIndex: 'name', width: 160 }, { title: '必填', key: 'required', width: 70 }, { title: '值', key: 'value' }, { title: '说明', dataIndex: 'description', ellipsis: true }]">
                      <template #bodyCell="{ column, record }">
                        <template v-if="column.key === 'required'"><Tag :color="record.required ? 'red' : 'default'">{{ record.required ? '是' : '否' }}</Tag></template>
                        <template v-else-if="column.key === 'value'"><Input v-model:value="record.value" :placeholder="record.name" size="small" /></template>
                      </template>
                    </Table>
                  </div>
                  <div v-if="headerParams.length" class="param-section">
                    <h4>Header 参数</h4>
                    <Table :dataSource="headerParams" :pagination="false" size="small" rowKey="name"
                           :columns="[{ title: '名称', dataIndex: 'name', width: 160 }, { title: '必填', key: 'required', width: 70 }, { title: '值', key: 'value' }, { title: '说明', dataIndex: 'description', ellipsis: true }]">
                      <template #bodyCell="{ column, record }">
                        <template v-if="column.key === 'required'"><Tag :color="record.required ? 'red' : 'default'">{{ record.required ? '是' : '否' }}</Tag></template>
                        <template v-else-if="column.key === 'value'"><Input v-model:value="record.value" :placeholder="record.name" size="small" /></template>
                      </template>
                    </Table>
                  </div>
                  <Empty v-if="!pathParams.length && !queryParams.length && !headerParams.length" description="此接口无路径 / 查询 / Header 参数" :image="Empty.PRESENTED_IMAGE_SIMPLE" />
                </TabPane>
                <TabPane key="body" tab="请求体">
                  <div class="body-toolbar">
                    <Space>
                      <Button size="small" @click="formatJson"><CodeOutlined /> 格式化</Button>
                      <Button size="small" @click="clearBody"><ClearOutlined /> 清空</Button>
                    </Space>
                  </div>
                  <div v-if="bodyFields.length" class="body-fields">
                    <Alert type="info" show-icon message="请求体字段说明（已根据 Schema 解析）" style="margin-bottom: 12px" />
                    <Table :dataSource="bodyFields" :pagination="false" size="small" rowKey="path" :scroll="{ y: 200 }"
                           :columns="[{ title: '字段', dataIndex: 'path', width: 200 }, { title: '类型', dataIndex: 'type', width: 140 }, { title: '必填', key: 'required', width: 70 }, { title: '说明', dataIndex: 'description', ellipsis: true }]">
                      <template #bodyCell="{ column, record }">
                        <template v-if="column.key === 'required'"><Tag :color="record.required ? 'red' : 'default'">{{ record.required ? '是' : '否' }}</Tag></template>
                      </template>
                    </Table>
                  </div>
                  <div class="body-editor">
                    <div class="editor-label">JSON 请求体</div>
                    <TextArea v-model:value="bodyJson" :rows="14" placeholder='{ "key": "value" }' class="json-textarea" />
                  </div>
                </TabPane>
                <TabPane key="response" tab="响应">
                  <div v-if="responseStatus !== null" class="response-meta">
                    <Space>
                      <Tag :color="statusColor(responseStatus)">Status: {{ responseStatus }}</Tag>
                      <Tag v-if="responseTime !== null">耗时: {{ responseTime }} ms</Tag>
                      <Button size="small" @click="copyResponse"><CopyOutlined /> 复制</Button>
                    </Space>
                  </div>
                  <pre v-if="responseData !== null" class="response-body">{{ typeof responseData === 'string' ? responseData : JSON.stringify(responseData, null, 2) }}</pre>
                  <Empty v-else description="发送请求后查看响应" :image="Empty.PRESENTED_IMAGE_SIMPLE" />
                </TabPane>
              </Tabs>
              <div class="send-bar">
                <Button type="primary" size="large" :loading="sending" @click="sendRequest">
                  <template #icon><SendOutlined /></template>
                  发送请求
                </Button>
              </div>
            </Card>
          </template>
          <div v-else class="welcome">
            <Empty>
              <template #description>
                <div>
                  <p style="font-size: 16px; margin-bottom: 8px">欢迎使用 Swagger 调试工具</p>
                  <p style="color: #8c8c8c; margin-bottom: 4px">① 添加环境（如 http://194.1.1.246:1210/v1）</p>
                  <p style="color: #8c8c8c">② 在环境下导入文档（如 .../v1/auth/v3/api-docs）</p>
                </div>
              </template>
              <Space>
                <Button type="primary" size="large" @click="openAddEnv"><EnvironmentOutlined /> 添加环境</Button>
                <Button size="large" :disabled="!activeEnv" @click="openImport"><PlusOutlined /> 导入文档</Button>
              </Space>
            </Empty>
          </div>
        </Content>
      </Layout>

      <!-- 环境弹窗 -->
      <Modal
          v-model:open="showEnvModal"
          :title="editingEnvId ? '编辑环境' : '添加环境'"
          :footer="envModalTab === 'json' && !editingEnvId ? null : undefined"
          @ok="saveEnv"
          ok-text="保存"
          cancel-text="取消"
          width="560px"
          destroy-on-close
      >
        <template v-if="editingEnvId">
          <Form layout="vertical" style="margin-top: 12px">
            <Form.Item label="环境名称" required>
              <Input v-model:value="envFormName" placeholder="例如：开发环境 / 测试环境 / 生产" />
            </Form.Item>
            <Form.Item label="环境地址" required>
              <Input v-model:value="envFormUrl" placeholder="例如：http://194.1.1.246:1210/v1">
                <template #prefix><LinkOutlined /></template>
              </Input>
            </Form.Item>
            <Alert type="info" show-icon message="环境地址为网关前缀，导入文档时会校验主机是否一致；请求时 = 环境地址 + 服务名 + 接口路径。" />
          </Form>
        </template>
        <template v-else>
          <Tabs v-model:activeKey="envModalTab" style="margin-top: 4px">
            <TabPane key="manual" tab="手动填写">
              <Form layout="vertical">
                <Form.Item label="环境名称" required>
                  <Input v-model:value="envFormName" placeholder="例如：开发环境 / 测试环境 / 生产" />
                </Form.Item>
                <Form.Item label="环境地址" required>
                  <Input v-model:value="envFormUrl" placeholder="例如：http://194.1.1.246:1210/v1">
                    <template #prefix><LinkOutlined /></template>
                  </Input>
                </Form.Item>
                <Alert type="info" show-icon message="环境地址为网关前缀，导入文档时会校验主机是否一致；请求时 = 环境地址 + 服务名 + 接口路径。" />
              </Form>
            </TabPane>
            <TabPane key="json" tab="从 JSON 导入">
              <Alert type="info" show-icon style="margin-bottom: 12px"
                     message="JSON 可包含环境、全局 Header、文档（可内嵌 Swagger 或仅填 URL 自动拉取）"
              />
              <Upload.Dragger :before-upload="handleEnvJsonUpload" :show-upload-list="false" accept=".json,application/json" :disabled="loading">
                <p class="ant-upload-drag-icon"><FileTextOutlined style="font-size: 48px; color: #1677ff" /></p>
                <p class="ant-upload-text">{{ loading ? '正在导入…' : '点击或拖拽环境 JSON 到此处' }}</p>
                <p class="ant-upload-hint">支持单环境对象、环境数组，或 { "environments": [...] }</p>
              </Upload.Dragger>
              <pre class="json-sample">{
  "name": "开发环境",
  "baseUrl": "http://194.1.1.246:1210/v1",
  "headers": [
    { "key": "Authorization", "value": "Bearer xxx", "enabled": true }
  ],
  "documents": [
    {
      "name": "认证服务",
      "serviceName": "auth",
      "source": "http://194.1.1.246:1210/v1/auth/v3/api-docs",
      "doc": { /* 可选，完整 Swagger JSON */ }
    }
  ]
}</pre>
            </TabPane>
          </Tabs>
        </template>
      </Modal>

      <!-- 导入文档 -->
      <Modal v-model:open="showImportModal" title="导入文档" :footer="null" width="560px" destroy-on-close>
        <Alert v-if="activeEnv" type="info" show-icon style="margin-bottom: 16px"
               :message="`当前环境：${activeEnv.name}`"
               :description="`地址：${activeEnv.baseUrl}。文档 URL 的主机必须与此一致。`"
        />
        <Tabs v-model:activeKey="importType">
          <TabPane key="url" tab="从 URL 加载">
            <Form layout="vertical">
              <Form.Item label="文档名称（可选）">
                <Input v-model:value="importName" placeholder="例如：认证服务 / 用户中心" allow-clear />
              </Form.Item>
              <Form.Item label="文档地址" required>
                <Input v-model:value="importUrl" placeholder="例如: http://194.1.1.246:1210/v1/auth/v3/api-docs" allow-clear>
                  <template #prefix><LinkOutlined /></template>
                </Input>
              </Form.Item>
              <Alert type="warning" show-icon style="margin-bottom: 16px"
                     message="服务名将从 URL 自动解析（如 .../v1/auth/v3/api-docs → auth），请求时拼接为：环境地址/auth + 接口路径"
              />
              <Button type="primary" block :loading="loading" @click="loadFromUrl(importUrl)">导入文档</Button>
            </Form>
          </TabPane>
          <TabPane key="file" tab="上传 JSON 文件">
            <Form layout="vertical" style="margin-bottom: 12px">
              <Form.Item label="文档名称 / 服务名">
                <Input v-model:value="importName" placeholder="文件导入时用作服务名，例如 auth" allow-clear />
              </Form.Item>
            </Form>
            <Upload.Dragger :before-upload="handleFileUpload" :show-upload-list="false" accept=".json,application/json">
              <p class="ant-upload-drag-icon"><FileTextOutlined style="font-size: 48px; color: #1677ff" /></p>
              <p class="ant-upload-text">点击或拖拽 JSON 文件到此处</p>
              <p class="ant-upload-hint">支持 Swagger 2.0 / OpenAPI 3.x · 同一环境可导入多个文档</p>
            </Upload.Dragger>
          </TabPane>
        </Tabs>
      </Modal>

      <!-- 全局 Header -->
      <Modal v-model:open="showHeaderModal" :title="activeEnv ? `环境 Header · ${activeEnv.name}` : '环境 Header'" @ok="showHeaderModal = false" ok-text="确定" cancel-text="取消" width="640px">
        <div v-if="activeEnv" class="header-list">
          <Alert type="info" show-icon style="margin-bottom: 12px" :message="`以下 Header 仅作用于环境「${activeEnv.name}」`" />
          <div v-for="(h, idx) in activeEnv.headers" :key="idx" class="header-row">
            <Switch v-model:checked="h.enabled" size="small" style="margin-right: 8px" />
            <Input v-model:value="h.key" placeholder="Header 名" style="width: 180px; margin-right: 8px" />
            <Input v-model:value="h.value" placeholder="值" style="flex: 1; margin-right: 8px" />
            <Button type="text" danger @click="removeGlobalHeader(idx)"><DeleteOutlined /></Button>
          </div>
          <Button type="dashed" block @click="addGlobalHeader" style="margin-top: 12px"><PlusOutlined /> 添加 Header</Button>
        </div>
        <Empty v-else description="请先选择环境" />
      </Modal>

      <!-- 重命名 -->
      <Modal v-model:open="showRenameModal" title="重命名文档" @ok="confirmRename" ok-text="确定" cancel-text="取消" width="400px">
        <Input v-model:value="renameValue" placeholder="文档名称" @pressEnter="confirmRename" />
      </Modal>
    </Layout>
  </ConfigProvider>
</template>

<style scoped>
/* 全局主题过渡：背景 / 边框 / 文字 丝滑切换 */
.app-layout,
.app-sider,
.logo,
.app-header,
.endpoint-card,
.send-bar,
.full-url-hint code,
.json-sample {
  transition:
      background-color 0.45s cubic-bezier(0.4, 0, 0.2, 1),
      border-color 0.45s cubic-bezier(0.4, 0, 0.2, 1),
      color 0.35s ease;
}

.app-layout { min-height: 100vh; background: #f0f2f5; }
.app-layout.is-dark { background: #141414; }
.app-sider { border-right: 1px solid #e8e8e8; display: flex; flex-direction: column; }
.is-dark .app-sider { border-right-color: #303030; }
.logo { height: 56px; display: flex; align-items: center; gap: 10px; padding: 0 16px; border-bottom: 1px solid #f0f0f0; font-weight: 600; font-size: 16px; }
.is-dark .logo { border-bottom-color: #303030; color: #fff; }
.logo-text { white-space: nowrap; }
.sider-actions { padding: 12px 12px 0; }
.section-block { padding: 12px 12px 0; }
.section-label { font-size: 12px; color: #8c8c8c; margin-bottom: 6px; }
.section-row { display: flex; align-items: center; }
.section-hint { font-size: 11px; color: #bfbfbf; margin-top: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.search-box { padding: 12px; }
.menu-wrapper { flex: 1; overflow: auto; padding-bottom: 24px; }
.api-menu { border-inline-end: none !important; }
.app-header { background: #fff; padding: 0 16px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #e8e8e8; height: 56px; line-height: 56px; }
.is-dark .app-header { background: #1f1f1f; border-bottom-color: #303030; }
.header-left { display: flex; align-items: center; }
.doc-title { font-size: 15px; font-weight: 500; }
.doc-title.muted { color: #8c8c8c; font-weight: 400; }
.app-content { padding: 16px; overflow: auto; }
.endpoint-card { border-radius: 8px; }
.endpoint-header { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.method-tag { font-weight: 700; font-size: 13px; min-width: 64px; text-align: center; margin: 0; }
.endpoint-path { font-family: 'SFMono-Regular', Consolas, Menlo, monospace; font-size: 15px; font-weight: 600; }
.endpoint-summary { color: #595959; font-size: 14px; }
.is-dark .endpoint-summary { color: #a6a6a6; }
.full-url-hint { font-size: 12px; color: #8c8c8c; margin-bottom: 8px; }
.full-url-hint code { background: rgba(0,0,0,0.06); padding: 2px 6px; border-radius: 4px; font-size: 12px; }
.is-dark .full-url-hint code { background: rgba(255,255,255,0.08); }
.endpoint-desc { color: #8c8c8c; margin-bottom: 16px; font-size: 13px; }
.request-tabs { margin-top: 8px; }
.param-section { margin-bottom: 20px; }
.param-section h4 { margin-bottom: 8px; font-size: 14px; }
.body-toolbar { margin-bottom: 12px; }
.body-fields { margin-bottom: 16px; }
.body-editor { margin-top: 8px; }
.editor-label { font-size: 13px; color: #595959; margin-bottom: 6px; }
.json-textarea { font-family: 'SFMono-Regular', Consolas, Menlo, monospace !important; font-size: 13px !important; }
.send-bar { margin-top: 20px; padding-top: 16px; border-top: 1px solid #f0f0f0; display: flex; justify-content: flex-end; }
.is-dark .send-bar { border-top-color: #303030; }
.response-meta { margin-bottom: 12px; }
.response-body { background: #1e1e1e; color: #d4d4d4; padding: 16px; border-radius: 6px; overflow: auto; max-height: 480px; font-size: 13px; font-family: 'SFMono-Regular', Consolas, Menlo, monospace; margin: 0; white-space: pre-wrap; word-break: break-all; }
.welcome { display: flex; align-items: center; justify-content: center; min-height: 60vh; border-radius: 8px; }
.header-list { max-height: 400px; overflow: auto; }
.header-row { display: flex; align-items: center; margin-bottom: 10px; }
.json-sample {
  margin-top: 12px;
  padding: 10px 12px;
  background: rgba(0,0,0,0.04);
  border-radius: 6px;
  font-size: 11px;
  line-height: 1.45;
  overflow: auto;
  max-height: 220px;
  color: #595959;
}
.is-dark .json-sample { background: rgba(255,255,255,0.06); color: #a6a6a6; }

/* ========== 拉灯泡线主题切换 ========== */
.theme-toggle-btn {
  position: relative;
  width: 40px;
  height: 40px;
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  overflow: visible;
}
.theme-toggle-btn .bulb-string {
  position: absolute;
  top: 2px;
  left: 50%;
  width: 1.5px;
  height: 8px;
  background: linear-gradient(to bottom, #bfbfbf, #8c8c8c);
  transform: translateX(-50%);
  border-radius: 1px;
  transform-origin: top center;
  transition: height 0.18s cubic-bezier(0.34, 1.4, 0.64, 1), background 0.3s;
}
.is-dark .theme-toggle-btn .bulb-string {
  background: linear-gradient(to bottom, #595959, #8c8c8c);
}
.theme-toggle-btn .bulb-icon-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transform: translateY(2px);
  transition: transform 0.18s cubic-bezier(0.34, 1.4, 0.64, 1);
}
.theme-toggle-btn .bulb-icon {
  font-size: 18px;
  transition: color 0.35s ease, filter 0.35s ease, transform 0.2s;
}
.theme-toggle-btn .bulb-icon.on {
  color: #faad14;
  filter: drop-shadow(0 0 4px rgba(250, 173, 20, 0.55));
}
.theme-toggle-btn .bulb-icon.off {
  color: #8c8c8c;
}
.is-dark .theme-toggle-btn .bulb-icon.off {
  color: #a6a6a6;
}

/* 拉线动作：线变长 + 灯泡下移，再回弹 */
.theme-toggle-btn.is-pulling .bulb-string {
  height: 16px;
  animation: string-pull 0.42s cubic-bezier(0.34, 1.4, 0.64, 1);
}
.theme-toggle-btn.is-pulling .bulb-icon-wrap {
  animation: bulb-pull 0.42s cubic-bezier(0.34, 1.4, 0.64, 1);
}
@keyframes string-pull {
  0% { height: 8px; }
  40% { height: 18px; }
  70% { height: 14px; }
  100% { height: 8px; }
}
@keyframes bulb-pull {
  0% { transform: translateY(2px); }
  40% { transform: translateY(12px); }
  70% { transform: translateY(6px); }
  100% { transform: translateY(2px); }
}

/* 暗色亮起时的微光脉冲 */
.theme-toggle-btn.is-pulling .bulb-icon.on {
  animation: bulb-glow 0.42s ease;
}
@keyframes bulb-glow {
  0%, 100% { filter: drop-shadow(0 0 4px rgba(250, 173, 20, 0.55)); }
  50% { filter: drop-shadow(0 0 10px rgba(250, 173, 20, 0.9)); }
}
</style>
