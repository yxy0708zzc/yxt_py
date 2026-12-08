<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Lock,
  Minus,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCog,
  UserMinus,
  Users,
} from 'lucide-vue-next'
import { getLocalUser, localAuthRequest } from '../../shared/api/localAuth'
import { useAuthStore } from '../../shared/stores/auth'

interface OrgUnit {
  id: string
  name: string
  parentId: string | null
  sortOrder: number
  canManage?: boolean
}
interface OrgMember {
  unitId: string | null
  userId: string
  username: string
  role: string
  title: string
}
interface OrgTree {
  org: { id: string; name: string } | null
  units: OrgUnit[]
  members: OrgMember[]
  candidates: { id: string; username: string }[]
  canManage: boolean
  role: string | null
}

const NODE_W = 232
const NODE_H = 124
const GAP_X = 34
const GAP_Y = 74
const MIN_ZOOM = 0.4
const MAX_ZOOM = 2

const emptyTree = (): OrgTree => ({
  org: null,
  units: [],
  members: [],
  candidates: [],
  canManage: false,
  role: null,
})

const tree = ref<OrgTree>(emptyTree())
const auth = useAuthStore()
const loading = ref(true)
const error = ref('')
const busy = ref(false)
const search = ref('')
const zoom = ref(1)
const pan = reactive({ x: 0, y: 0 })
const collapsed = ref<string[]>([])
const offsets = ref<Record<string, { dx: number; dy: number }>>({})
const dialog = ref<
  | { type: 'unit'; parentId: string; value: string }
  | { type: 'rename'; unitId: string; value: string }
  | { type: 'people'; unitId: string; name: string; keyword: string; selected: string; title: string }
  | { type: 'dismiss'; userId: string; username: string }
  | { type: 'delete'; unitId: string; name: string }
  | null
>(null)
const contextMenu = ref<{ x: number; y: number; unit: OrgUnit } | null>(null)
const viewportRef = ref<HTMLDivElement | null>(null)
const nodeHeights = reactive<Record<string, number>>({})
const nodeRefs = new Map<string, HTMLElement>()
let heightObserver: ResizeObserver | null = null

function setNodeRef(id: string, el: unknown) {
  if (el instanceof HTMLElement) {
    nodeRefs.set(id, el)
    heightObserver?.observe(el)
    nodeHeights[id] = el.offsetHeight
    return
  }
  const previous = nodeRefs.get(id)
  if (previous) heightObserver?.unobserve(previous)
  nodeRefs.delete(id)
  delete nodeHeights[id]
}

const storageKey = (suffix: string) => `yxt_org_${suffix}:${getLocalUser()?.id || 'visitor'}`

function loadLocalState() {
  try {
    const rawCollapsed = window.localStorage.getItem(storageKey('collapsed'))
    if (rawCollapsed) collapsed.value = JSON.parse(rawCollapsed) as string[]
    const rawOffsets = window.localStorage.getItem(storageKey('layout'))
    if (rawOffsets) offsets.value = JSON.parse(rawOffsets) as Record<string, { dx: number; dy: number }>
  } catch {
    /* 本地偏好读取失败时使用默认布局 */
  }
}
function saveCollapsed() {
  try {
    window.localStorage.setItem(storageKey('collapsed'), JSON.stringify(collapsed.value))
  } catch {
    /* ignore */
  }
}
function saveOffsets() {
  try {
    window.localStorage.setItem(storageKey('layout'), JSON.stringify(offsets.value))
  } catch {
    /* ignore */
  }
}

async function refresh() {
  loading.value = true
  error.value = ''
  if (!auth.isLoggedIn) {
    tree.value = emptyTree()
    loading.value = false
    return
  }
  try {
    tree.value = await localAuthRequest<OrgTree>('org/tree')
    if (tree.value.org) window.setTimeout(fitView, 60)
    void loadInvites()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '组织架构加载失败'
  } finally {
    loading.value = false
  }
}

/* ---------- 邀请码 / 加入组织 ---------- */
interface OrgInvite {
  code: string
  createdAt: string
  usedAt: string | null
  usedByName: string | null
  createdByName: string | null
  status: 'available' | 'used'
}

const invites = ref<OrgInvite[]>([])
const inviteBusy = ref(false)
const inviteCopied = ref('')
const inviteFilter = ref<'all' | 'available' | 'used'>('all')
const joinCode = ref('')
const joinBusy = ref(false)
const joinError = ref('')

const availableInvites = computed(() => invites.value.filter((item) => item.status === 'available'))
const usedInvites = computed(() => invites.value.filter((item) => item.status === 'used'))
const visibleInvites = computed(() =>
  inviteFilter.value === 'all'
    ? invites.value
    : invites.value.filter((item) => item.status === inviteFilter.value),
)

const formatInvite = (code: string) =>
  code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code

const when = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function loadInvites() {
  if (tree.value.role !== 'admin') {
    invites.value = []
    return
  }
  try {
    invites.value = (await localAuthRequest<{ invites: OrgInvite[] }>('org/invites')).invites
  } catch {
    /* 非管理员或未加入组织时忽略 */
  }
}

async function createInvite() {
  if (inviteBusy.value) return
  inviteBusy.value = true
  try {
    await localAuthRequest('org/invites', {})
    await loadInvites()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '生成邀请码失败'
  } finally {
    inviteBusy.value = false
  }
}

async function deleteInvite(code: string) {
  if (inviteBusy.value) return
  inviteBusy.value = true
  try {
    await localAuthRequest('org/invites/delete', { code })
    await loadInvites()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除邀请码失败'
  } finally {
    inviteBusy.value = false
  }
}

async function copyInvite(code: string) {
  try {
    await navigator.clipboard.writeText(formatInvite(code))
    inviteCopied.value = code
    window.setTimeout(() => {
      if (inviteCopied.value === code) inviteCopied.value = ''
    }, 1500)
  } catch {
    /* 复制不可用时让用户手动选中 */
  }
}

async function joinOrganization() {
  if (joinBusy.value) return
  joinError.value = ''
  const code = joinCode.value.replace(/[^0-9a-zA-Z]/g, '')
  if (!code) {
    joinError.value = '请输入邀请码'
    return
  }
  joinBusy.value = true
  try {
    await localAuthRequest('org/join', { code })
    joinCode.value = ''
    await refresh()
  } catch (e) {
    joinError.value = e instanceof Error ? e.message : '加入组织失败'
  } finally {
    joinBusy.value = false
  }
}

const memberRows = computed(() =>
  tree.value.members
    .map((member) => ({
      ...member,
      unitName: tree.value.units.find((unit) => unit.id === member.unitId)?.name || '未分配部门',
    }))
    .sort(
      (a, b) =>
        a.unitName.localeCompare(b.unitName) || a.username.localeCompare(b.username),
    ),
)

function askDismiss(row: { userId: string; username: string }) {
  dialog.value = { type: 'dismiss', userId: row.userId, username: row.username }
}

const memberMap = computed(() => {
  const map = new Map<string, OrgMember[]>()
  for (const member of tree.value.members) {
    // 刚加入组织、还没分配部门的人不进任何卡片
    if (!member.unitId) continue
    const list = map.get(member.unitId) ?? []
    list.push(member)
    map.set(member.unitId, list)
  }
  return map
})

const roleLabel = computed(
  () => ({ admin: '组织管理员', manager: '部门负责人' })[tree.value.role ?? ''] || '只读成员',
)
const roleBadgeClass = computed(() =>
  tree.value.role === 'admin'
    ? 'org-badge org-badge--admin'
    : tree.value.role === 'manager'
      ? 'org-badge org-badge--manager'
      : 'org-badge',
)

const childrenMap = computed(() => {
  const map = new Map<string, OrgUnit[]>()
  for (const unit of tree.value.units) {
    const key = unit.parentId ?? ''
    const list = map.get(key) ?? []
    list.push(unit)
    map.set(key, list)
  }
  for (const list of map.values()) list.sort((a, b) => a.sortOrder - b.sortOrder)
  return map
})

const roots = computed(() => childrenMap.value.get('') ?? [])

const isCollapsed = (id: string) => collapsed.value.includes(id)

function visibleUnits(): OrgUnit[] {
  const result: OrgUnit[] = []
  const walk = (unit: OrgUnit) => {
    result.push(unit)
    if (isCollapsed(unit.id)) return
    for (const child of childrenMap.value.get(unit.id) ?? []) walk(child)
  }
  for (const root of roots.value) walk(root)
  return result
}

interface PositionedNode {
  unit: OrgUnit
  x: number
  y: number
  depth: number
  members: OrgMember[]
  hiddenChildren: number
  canManage: boolean
}

const layout = computed(() => {
  const positions = new Map<string, { x: number; y: number; depth: number }>()
  let cursor = 0
  const place = (unit: OrgUnit, depth: number): number => {
    // 排版始终基于完整树：折叠只控制渲染，不能让兄弟节点跟着重排（否则收放时会弹动）
    const kids = childrenMap.value.get(unit.id) ?? []
    let x: number
    if (!kids.length) {
      x = cursor
      cursor += NODE_W + GAP_X
    } else {
      const childXs = kids.map((child) => place(child, depth + 1))
      x = (childXs[0] + childXs[childXs.length - 1]) / 2
    }
    positions.set(unit.id, { x, y: depth * (NODE_H + GAP_Y), depth })
    return x
  }
  for (const root of roots.value) place(root, 0)
  return positions
})

const nodes = computed<PositionedNode[]>(() =>
  visibleUnits().map((unit) => {
    const base = layout.value.get(unit.id) ?? { x: 0, y: 0, depth: 0 }
    const offset = offsets.value[unit.id] ?? { dx: 0, dy: 0 }
    return {
      unit,
      depth: base.depth,
      x: base.x + offset.dx,
      y: base.y + offset.dy,
      members: memberMap.value.get(unit.id) ?? [],
      hiddenChildren: (childrenMap.value.get(unit.id) ?? []).length,
      canManage: Boolean(unit.canManage),
    }
  }),
)

/** 卡片上只展示一位「负责人」：优先有职位的人，否则第一位。 */
function leadOf(members: OrgMember[]): OrgMember | null {
  return members.find((member) => member.title) ?? members[0] ?? null
}

const edges = computed(() => {
  const byId = new Map(nodes.value.map((node) => [node.unit.id, node]))
  const list: { id: string; path: string }[] = []
  for (const node of nodes.value) {
    const parentId = node.unit.parentId
    if (!parentId) continue
    const parent = byId.get(parentId)
    if (!parent) continue
    const x1 = parent.x + NODE_W / 2
    const y1 = parent.y + (nodeHeights[parentId] ?? NODE_H)
    const x2 = node.x + NODE_W / 2
    const y2 = node.y
    list.push({ id: `${parentId}-${node.unit.id}`, path: elbowPath(x1, y1, x2, y2) })
  }
  return list
})

// 圆润 S 曲线：从父卡片底边中点垂直接出，平滑过渡到子卡片顶边中点
function elbowPath(x1: number, y1: number, x2: number, y2: number) {
  const span = Math.max(18, (y2 - y1) * 0.55)
  return `M${x1},${y1} C${x1},${y1 + span} ${x2},${y2 - span} ${x2},${y2}`
}

// 画布范围：取所有节点的包围盒（含拖动后的负坐标），确保连线不会被裁掉
const frozenBounds = ref<{ ox: number; oy: number; w: number; h: number } | null>(null)

function computeBounds() {
  if (!layout.value.size) return { ox: 0, oy: 0, w: 900, h: 420 }
  let minX = 0
  let minY = 0
  let maxX = 0
  let maxY = 0
  // 也用完整树：折叠后画布原点不变，可见节点视觉位置就不会跳
  for (const [id, base] of layout.value) {
    const offset = offsets.value[id] ?? { dx: 0, dy: 0 }
    const x = base.x + offset.dx
    const y = base.y + offset.dy
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + NODE_W)
    maxY = Math.max(maxY, y + (nodeHeights[id] ?? NODE_H))
  }
  const pad = 48
  const ox = minX - pad
  const oy = minY - pad
  return { ox, oy, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
}

// 拖动中冻结范围，避免偏移导致画布原点滑动、卡片跳动
const canvasBounds = computed(() => frozenBounds.value ?? computeBounds())

const matchedIds = computed(() => {
  const keyword = search.value.trim()
  if (!keyword) return new Set<string>()
  return new Set(
    tree.value.units.filter((unit) => unit.name.includes(keyword)).map((unit) => unit.id),
  )
})

function toggleCollapsed(id: string) {
  collapsed.value = isCollapsed(id)
    ? collapsed.value.filter((item) => item !== id)
    : [...collapsed.value, id]
  saveCollapsed()
}

function expandAll() {
  collapsed.value = []
  saveCollapsed()
}

function collapseAll() {
  collapsed.value = tree.value.units
    .filter((unit) => (childrenMap.value.get(unit.id) ?? []).length > 0)
    .map((unit) => unit.id)
  saveCollapsed()
}

function resetLayout() {
  offsets.value = {}
  saveOffsets()
  fitView()
}

function applyZoom(next: number, anchorX?: number, anchorY?: number) {
  const viewport = viewportRef.value
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(next.toFixed(3))))
  if (!viewport) {
    zoom.value = clamped
    return
  }
  const rect = viewport.getBoundingClientRect()
  const mx = anchorX === undefined ? rect.width / 2 : anchorX - rect.left
  const my = anchorY === undefined ? rect.height / 2 : anchorY - rect.top
  const wx = (mx - pan.x) / zoom.value
  const wy = (my - pan.y) / zoom.value
  pan.x = mx - wx * clamped
  pan.y = my - wy * clamped
  zoom.value = clamped
}

let fitRetry = 0

function fitView() {
  const viewport = viewportRef.value
  if (!viewport) return
  const width = viewport.clientWidth
  const height = viewport.clientHeight
  // 刚挂载时尺寸可能还是 0，先重试，避免把缩放压到下限
  if (width < 160 || height < 120) {
    if (fitRetry < 6) {
      fitRetry += 1
      window.setTimeout(fitView, 120)
    }
    return
  }
  fitRetry = 0
  const scale = Math.min(
    1,
    Math.max(
      MIN_ZOOM,
      Math.min(
        (width - 64) / Math.max(canvasBounds.value.w, 1),
        (height - 64) / Math.max(canvasBounds.value.h, 1),
      ),
    ),
  )
  zoom.value = Number(scale.toFixed(2))
  pan.x = Math.max(24, (width - canvasBounds.value.w * zoom.value) / 2)
  pan.y = Math.max(16, (height - canvasBounds.value.h * zoom.value) / 2)
}

/* ---------- 画布平移 / 双指缩放 ---------- */
let panState: { startX: number; startY: number; originX: number; originY: number } | null = null
const pointers = new Map<number, { x: number; y: number }>()
let pinchStart: { distance: number; zoom: number; cx: number; cy: number } | null = null

function onViewportPointerDown(event: PointerEvent) {
  const target = event.target as HTMLElement
  if (target.closest('.org-zoom')) return
  if (event.pointerType === 'touch')
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size >= 2) {
    panState = null
    pinchStart = null
    return
  }
  if (target.closest('.org-node')) return
  if (event.button !== 0) return
  panState = {
    startX: event.clientX,
    startY: event.clientY,
    originX: pan.x,
    originY: pan.y,
  }
  viewportRef.value?.setPointerCapture?.(event.pointerId)
}

function onViewportPointerMove(event: PointerEvent) {
  if (event.pointerType === 'touch' || pointers.has(event.pointerId)) {
    if (event.pointerType === 'touch') pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      if (!pinchStart)
        pinchStart = {
          distance,
          zoom: zoom.value,
          cx: (a.x + b.x) / 2,
          cy: (a.y + b.y) / 2,
        }
      else if (pinchStart.distance > 0)
        applyZoom(pinchStart.zoom * (distance / pinchStart.distance), pinchStart.cx, pinchStart.cy)
      return
    }
  }
  if (!panState) return
  pan.x = panState.originX + (event.clientX - panState.startX)
  pan.y = panState.originY + (event.clientY - panState.startY)
}

function onViewportPointerUp(event: PointerEvent) {
  pointers.delete(event.pointerId)
  if (pointers.size < 2) pinchStart = null
  if (pointers.size === 1) {
    const [remaining] = [...pointers.values()]
    panState = {
      startX: remaining.x,
      startY: remaining.y,
      originX: pan.x,
      originY: pan.y,
    }
    return
  }
  panState = null
}

function onWheel(event: WheelEvent) {
  // 只有双指缩放（浏览器把它报成 ctrl+wheel）才缩放树；
  // 普通滚轮与双指上下/左右滑动保持浏览器默认行为，滚动整个页面。
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  const delta = Math.max(-240, Math.min(240, event.deltaY))
  applyZoom(zoom.value * Math.exp(-delta * 0.01), event.clientX, event.clientY)
}

/* ---------- 拖动卡片（仅本地布局偏移，不影响组织关系） ---------- */
let drag: { id: string; startX: number; startY: number; originDx: number; originDy: number } | null = null
const dragging = ref(false)

function startDrag(event: PointerEvent, unit: OrgUnit) {
  if (event.button !== 0) return
  const offset = offsets.value[unit.id] ?? { dx: 0, dy: 0 }
  drag = {
    id: unit.id,
    startX: event.clientX,
    startY: event.clientY,
    originDx: offset.dx,
    originDy: offset.dy,
  }
  dragging.value = true
  frozenBounds.value = { ...canvasBounds.value }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function onPointerMove(event: PointerEvent) {
  if (!drag) return
  const dx = drag.originDx + (event.clientX - drag.startX) / zoom.value
  const dy = drag.originDy + (event.clientY - drag.startY) / zoom.value
  offsets.value = { ...offsets.value, [drag.id]: { dx, dy } }
}

function onPointerUp() {
  if (!drag) return
  drag = null
  dragging.value = false
  frozenBounds.value = null
  saveOffsets()
}

/* ---------- 增删改 ---------- */
async function submitDialog() {
  const current = dialog.value
  if (!current || busy.value) return
  busy.value = true
  try {
    if (current.type === 'unit') {
      const name = current.value.trim()
      if (!name) return
      tree.value = await localAuthRequest<OrgTree>('org/units/create', {
        name,
        parentId: current.parentId,
      })
      if (current.parentId && isCollapsed(current.parentId)) toggleCollapsed(current.parentId)
    } else if (current.type === 'rename') {
      const name = current.value.trim()
      if (!name) return
      tree.value = await localAuthRequest<OrgTree>('org/units/update', {
        id: current.unitId,
        name,
      })
    } else if (current.type === 'people') {
      if (!current.selected) return
      tree.value = await localAuthRequest<OrgTree>('org/members/add', {
        unitId: current.unitId,
        userId: current.selected,
        title: current.title.trim(),
      })
      dialog.value = { ...current, keyword: '', selected: '', title: '' }
      return
    } else if (current.type === 'dismiss') {
      await localAuthRequest('org/members/dismiss', { userId: current.userId })
      dialog.value = null
      await refresh()
      return
    } else if (current.type === 'delete') {
      tree.value = await localAuthRequest<OrgTree>('org/units/delete', { id: current.unitId })
    }
    dialog.value = null
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败'
  } finally {
    busy.value = false
  }
}

async function removeMember(unitId: string, userId: string) {
  busy.value = true
  try {
    tree.value = await localAuthRequest<OrgTree>('org/members/remove', { unitId, userId })
  } catch (e) {
    error.value = e instanceof Error ? e.message : '移除成员失败'
  } finally {
    busy.value = false
  }
}

function openPeople(unit: OrgUnit) {
  closeContextMenu()
  dialog.value = {
    type: 'people',
    unitId: unit.id,
    name: unit.name,
    keyword: '',
    selected: '',
    title: '',
  }
}

const peopleMembers = computed<OrgMember[]>(() => {
  const current = dialog.value
  if (!current || current.type !== 'people') return []
  return memberMap.value.get(current.unitId) ?? []
})

/* ---------- 卡片右键菜单：加子部门 / 重命名 / 删除 ---------- */
function openContextMenu(event: MouseEvent, node: PositionedNode) {
  if (!node.canManage) return
  event.preventDefault()
  contextMenu.value = {
    x: Math.min(event.clientX, window.innerWidth - 180),
    y: Math.min(event.clientY, window.innerHeight - 150),
    unit: node.unit,
  }
}

function closeContextMenu() {
  contextMenu.value = null
}

function menuCreateChild() {
  const unit = contextMenu.value?.unit
  closeContextMenu()
  if (!unit) return
  dialog.value = { type: 'unit', parentId: unit.id, value: '' }
}

function menuRename() {
  const unit = contextMenu.value?.unit
  closeContextMenu()
  if (!unit) return
  dialog.value = { type: 'rename', unitId: unit.id, value: unit.name }
}

function menuDelete() {
  const unit = contextMenu.value?.unit
  closeContextMenu()
  if (!unit || !unit.parentId) return
  dialog.value = { type: 'delete', unitId: unit.id, name: unit.name }
}

const memberOptions = computed(() => {
  const current = dialog.value
  if (!current || current.type !== 'people') return []
  const joined = new Set((memberMap.value.get(current.unitId) ?? []).map((m) => m.userId))
  const keyword = current.keyword.trim()
  return tree.value.candidates.filter(
    (item) => !joined.has(item.id) && (!keyword || item.username.includes(keyword)),
  )
})

onMounted(() => {
  loadLocalState()
  void refresh()
  if (typeof ResizeObserver !== 'undefined') {
    heightObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.unitId
        if (id) nodeHeights[id] = (entry.target as HTMLElement).offsetHeight
      }
    })
    for (const el of nodeRefs.values()) heightObserver.observe(el)
  }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('resize', fitView)
  window.addEventListener('click', closeContextMenu)
  window.addEventListener('scroll', closeContextMenu, true)
})
onBeforeUnmount(() => {
  heightObserver?.disconnect()
  heightObserver = null
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('resize', fitView)
  window.removeEventListener('click', closeContextMenu)
  window.removeEventListener('scroll', closeContextMenu, true)
})

watch(loading, (value) => {
  if (!value) window.setTimeout(fitView, 60)
})
</script>

<template>
  <div class="org-page page-container">
    <header class="org-header">
      <div>
        <p class="org-eyebrow">ORGANIZATION</p>
        <h1>{{ tree.org?.name || '我的组织' }}</h1>
        <p class="org-sub">
          <template v-if="tree.org">
            {{ tree.units.length }} 个部门 · {{ tree.members.length }} 位成员
            <span :class="roleBadgeClass">
              <ShieldCheck v-if="tree.role === 'admin'" :size="12" />
              <UserCog v-else-if="tree.role === 'manager'" :size="12" />
              <Lock v-else :size="12" />
              {{ roleLabel }}
            </span>
            <em v-if="tree.role === 'manager'" class="org-scope">仅可管理自己所在部门及下级部门</em>
          </template>
          <template v-else>每人归属于一个组织，尚未加入时看不到组织架构。</template>
        </p>
      </div>
      <div class="org-toolbar">
        <label class="org-search">
          <Search :size="14" />
          <input v-model="search" type="search" placeholder="搜索部门" aria-label="搜索部门" />
        </label>
        <button class="org-btn" type="button" @click="expandAll">展开全部</button>
        <button class="org-btn" type="button" @click="collapseAll">收起全部</button>
        <button class="org-btn" type="button" @click="resetLayout">重置视图</button>
      </div>
    </header>

    <div v-if="error" class="org-alert" role="alert">
      {{ error }}
      <button type="button" @click="error = ''">关闭</button>
    </div>

    <div v-if="loading" class="org-empty">正在加载组织架构…</div>

    <div v-else-if="!auth.isLoggedIn" class="org-empty">
      <Lock :size="30" />
      <p>登录后查看组织架构</p>
      <small>组织架构仅对已加入组织的成员开放，登录后按你的组织范围加载。</small>
      <RouterLink class="org-btn org-btn--primary" :to="{ path: '/login', query: { redirect: '/workspace/organization' } }">
        去登录
      </RouterLink>
    </div>

    <div v-else-if="!tree.org" class="org-empty">
      <Users :size="30" />
      <p>你还没有加入任何组织</p>
      <small>向组织管理员索取一次性邀请码，填入后即可加入。</small>
      <form class="org-join" @submit.prevent="joinOrganization">
        <input
          v-model="joinCode"
          class="org-input"
          type="text"
          maxlength="12"
          placeholder="XXXX-XXXX"
          aria-label="邀请码"
        />
        <button class="org-btn org-btn--primary" type="submit" :disabled="joinBusy">
          {{ joinBusy ? '加入中…' : '加入组织' }}
        </button>
      </form>
      <p v-if="joinError" class="org-join__error">{{ joinError }}</p>
    </div>

    <div v-else-if="!tree.units.length" class="org-empty">
      <Users :size="30" />
      <p>该组织还没有部门</p>
      <small>根部门由后台创建，创建后管理员即可继续搭建下级部门。</small>
    </div>

    <div v-else class="org-stage-wrap">
      <div
        ref="viewportRef"
        class="org-viewport"
        @pointerdown="onViewportPointerDown"
        @pointermove="onViewportPointerMove"
        @pointerup="onViewportPointerUp"
        @pointercancel="onViewportPointerUp"
        @wheel="onWheel"
      >
        <div
          class="org-canvas"
          :style="{
            width: `${canvasBounds.w}px`,
            height: `${canvasBounds.h}px`,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }"
        >
          <svg
            class="org-edges"
            :viewBox="`${canvasBounds.ox} ${canvasBounds.oy} ${canvasBounds.w} ${canvasBounds.h}`"
            :width="canvasBounds.w"
            :height="canvasBounds.h"
            aria-hidden="true"
          >
            <path v-for="edge in edges" :key="edge.id" :d="edge.path" />
          </svg>

          <article
            v-for="node in nodes"
            :key="node.unit.id"
            :ref="(el) => setNodeRef(node.unit.id, el)"
            :data-unit-id="node.unit.id"
            class="org-node"
            :class="{ 'is-match': matchedIds.has(node.unit.id) }"
            :style="{
              left: `${node.x - canvasBounds.ox}px`,
              top: `${node.y - canvasBounds.oy}px`,
              width: `${NODE_W}px`,
            }"
            @contextmenu="openContextMenu($event, node)"
          >
            <header class="org-node__head" @pointerdown="startDrag($event, node.unit)">
              <span class="org-node__grip" aria-hidden="true">⋮⋮</span>
              <strong>{{ node.unit.name }}</strong>
              <button
                v-if="node.hiddenChildren"
                class="org-node__fold"
                type="button"
                :aria-label="isCollapsed(node.unit.id) ? '展开下级部门' : '收起下级部门'"
                @pointerdown.stop
                @click.stop="toggleCollapsed(node.unit.id)"
              >
                <ChevronRight v-if="isCollapsed(node.unit.id)" :size="14" />
                <ChevronDown v-else :size="14" />
                <span v-if="isCollapsed(node.unit.id)">{{ node.hiddenChildren }}</span>
              </button>
            </header>

            <ul v-if="leadOf(node.members)" class="org-node__members">
              <li :key="leadOf(node.members)!.userId">
                <span>{{ leadOf(node.members)!.username }}</span>
                <em v-if="leadOf(node.members)!.title">{{ leadOf(node.members)!.title }}</em>
              </li>
            </ul>
            <p v-else class="org-node__empty">暂无成员</p>

            <footer v-if="node.canManage" class="org-node__actions">
              <button type="button" @pointerdown.stop @click.stop="openPeople(node.unit)">
                人员管理
              </button>
            </footer>
          </article>
        </div>

        <div class="org-zoom">
          <button type="button" aria-label="缩小" @click.stop="applyZoom(zoom - 0.1)">
            <Minus :size="14" />
          </button>
          <span>{{ Math.round(zoom * 100) }}%</span>
          <button type="button" aria-label="放大" @click.stop="applyZoom(zoom + 0.1)">
            <Plus :size="14" />
          </button>
          <button type="button" class="org-zoom__fit" @click.stop="fitView">适配</button>
        </div>
      </div>
      <p class="org-hint">拖动空白处平移画布 · 滚轮或双指缩放 · 拖动卡片标题调整位置（仅本地） · 右键卡片可加子部门 / 重命名 / 删除</p>
    </div>

    <!-- 组织管理：邀请码 + 全部成员（仅组织管理员） -->
    <section v-if="tree.org && tree.role === 'admin'" class="org-manage">
      <article class="org-manage__card">
        <header>
          <h2><KeyRound :size="16" /> 邀请码</h2>
          <p>一次性：每个码只能被一个人使用；新建不会影响已有邀请码。</p>
        </header>
        <div class="org-invite-bar">
          <button
            class="org-btn org-btn--primary"
            type="button"
            :disabled="inviteBusy"
            @click="createInvite"
          >
            <KeyRound :size="12" /> {{ inviteBusy ? '生成中…' : '创建新验证码' }}
          </button>
          <span v-if="availableInvites.length" class="org-invite-bar__hint">
            当前有 {{ availableInvites.length }} 个可用
          </span>
        </div>

        <div v-if="invites.length" class="org-invite-tabs">
          <button
            type="button"
            :class="{ active: inviteFilter === 'all' }"
            @click="inviteFilter = 'all'"
          >
            全部 {{ invites.length }}
          </button>
          <button
            type="button"
            :class="{ active: inviteFilter === 'available' }"
            @click="inviteFilter = 'available'"
          >
            可用 {{ availableInvites.length }}
          </button>
          <button
            type="button"
            :class="{ active: inviteFilter === 'used' }"
            @click="inviteFilter = 'used'"
          >
            已使用 {{ usedInvites.length }}
          </button>
        </div>

        <ul v-if="visibleInvites.length" class="org-invite-list">
          <li v-for="item in visibleInvites" :key="item.code" :class="`is-${item.status}`">
            <code>{{ formatInvite(item.code) }}</code>
            <span class="org-invite-status">
              <template v-if="item.status === 'available'">可用</template>
              <template v-else>
                已由 {{ item.usedByName || '成员' }} 使用
              </template>
            </span>
            <time>{{ when(item.createdAt) }}</time>
            <div class="org-invite-btns">
              <button
                v-if="item.status === 'available'"
                class="org-btn"
                type="button"
                @click="copyInvite(item.code)"
              >
                <Copy :size="12" /> {{ inviteCopied === item.code ? '已复制' : '复制' }}
              </button>
              <button
                v-if="item.status === 'available'"
                class="org-btn org-btn--danger"
                type="button"
                :disabled="inviteBusy"
                @click="deleteInvite(item.code)"
              >
                <Trash2 :size="12" /> 删除
              </button>
            </div>
          </li>
        </ul>
        <p v-else class="org-invite-bar__hint">
          {{ invites.length ? '该类别下没有邀请码' : '还没有创建过邀请码' }}
        </p>
      </article>

      <article class="org-manage__card">
        <header>
          <h2><Users :size="16" /> 全部成员（{{ memberRows.length }}）</h2>
          <p>开除会解除组织归属并清空该成员的对话、文档、附件与消息，账号与个人信息保留。</p>
        </header>
        <ul class="org-member-list">
          <li v-for="row in memberRows" :key="row.unitId + row.userId">
            <span class="org-member-list__name">{{ row.username }}</span>
            <span class="org-member-list__meta">
              {{ row.unitName }}<template v-if="row.title"> · {{ row.title }}</template>
            </span>
            <button
              v-if="tree.role === 'admin' && row.userId !== auth.user?.id"
              class="org-btn org-btn--danger"
              type="button"
              @click="askDismiss(row)"
            >
              <UserMinus :size="12" /> 开除
            </button>
          </li>
          <li v-if="!memberRows.length" class="org-member-list__empty">还没有成员</li>
        </ul>
      </article>
    </section>

    <!-- 卡片右键菜单 -->
    <Teleport to="body">
      <div
        v-if="contextMenu"
        class="org-menu__backdrop"
        @click="closeContextMenu"
        @contextmenu.prevent="closeContextMenu"
      />
      <div
        v-if="contextMenu"
        class="org-menu"
        role="menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
        @click.stop
      >
        <button type="button" role="menuitem" @click="menuCreateChild">
          <Plus :size="13" /> 添加子部门
        </button>
        <button type="button" role="menuitem" @click="menuRename">
          <Pencil :size="13" /> 重命名
        </button>
        <button
          type="button"
          role="menuitem"
          class="org-menu__danger"
          :disabled="!contextMenu.unit.parentId"
          :title="contextMenu.unit.parentId ? '' : '根部门由后台维护，不能删除'"
          @click="menuDelete"
        >
          <Trash2 :size="13" /> 删除部门
        </button>
      </div>
    </Teleport>

    <!-- 简单模态 -->
    <Teleport to="body">
      <div v-if="dialog" class="org-modal" role="dialog" aria-modal="true" @click.self="dialog = null">
        <div class="org-modal__card">
          <h3 v-if="dialog.type === 'unit'">新建部门</h3>
          <h3 v-else-if="dialog.type === 'rename'">重命名部门</h3>
          <h3 v-else-if="dialog.type === 'people'">{{ dialog.name }} · 人员</h3>
          <h3 v-else-if="dialog.type === 'dismiss'">开除成员</h3>
          <h3 v-else>删除部门</h3>

          <template v-if="dialog.type === 'unit' || dialog.type === 'rename'">
            <input
              v-model="dialog.value"
              class="org-input"
              type="text"
              maxlength="40"
              placeholder="例如：综治办 / 物业服务中心"
              @keyup.enter="submitDialog"
            />
          </template>

          <template v-else-if="dialog.type === 'people'">
            <ul class="org-people">
              <li v-for="member in peopleMembers" :key="member.userId">
                <span>{{ member.username }}</span>
                <em v-if="member.title">{{ member.title }}</em>
                <button type="button" :disabled="busy" @click="removeMember(dialog.unitId, member.userId)">
                  移出
                </button>
              </li>
              <li v-if="!peopleMembers.length" class="org-people__empty">该部门还没有成员</li>
            </ul>
            <p class="org-modal__label">添加成员</p>
            <input v-model="dialog.keyword" class="org-input" type="search" placeholder="搜索账号" />
            <select v-model="dialog.selected" class="org-input" size="5">
              <option v-for="item in memberOptions" :key="item.id" :value="item.id">
                {{ item.username }}
              </option>
            </select>
            <input v-model="dialog.title" class="org-input" type="text" maxlength="30" placeholder="职位（可选，如：主任）" />
          </template>

          <p v-else-if="dialog.type === 'dismiss'" class="org-modal__warning">
            将清空「{{ dialog.username }}」的全部对话、文档、附件与站内消息，并解除组织归属，
            <strong>无法恢复</strong>。账号与个人信息会保留，之后可凭邀请码加入其他组织。
          </p>

          <p v-else class="org-modal__warning">
            删除「{{ dialog.name }}」会同时删除其下级部门与成员归属，确定继续？
          </p>

          <div class="org-modal__actions">
            <button class="org-btn" type="button" @click="dialog = null">
              {{ dialog.type === 'people' ? '关闭' : '取消' }}
            </button>
            <button
              class="org-btn"
              :class="dialog.type === 'dismiss' ? 'org-btn--danger' : 'org-btn--primary'"
              type="button"
              :disabled="busy"
              @click="submitDialog"
            >
              {{
                busy
                  ? '处理中…'
                  : dialog.type === 'people'
                    ? '添加成员'
                    : dialog.type === 'dismiss'
                      ? '确认开除'
                      : '确定'
              }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.org-page {
  padding-block: 18px 32px;
}
.org-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 18px;
}
.org-eyebrow {
  margin: 0 0 6px;
  color: var(--color-brand);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
}
.org-header h1 {
  margin: 0 0 6px;
  font-family: var(--serif);
  font-size: 28px;
  font-weight: 900;
}
.org-sub {
  margin: 0;
  color: var(--color-muted);
  font-size: 13px;
}
.org-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.org-search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  height: 34px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #9b9196;
}
.org-search input {
  width: 132px;
  border: 0;
  outline: 0;
  background: transparent;
  font-size: 12px;
}
.org-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: #fff;
  color: #4a4448;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.18s ease, border-color 0.18s ease;
}
.org-btn:hover {
  border-color: #e0b8c0;
  background: #fdf6f7;
}
.org-btn--primary {
  border-color: transparent;
  background: linear-gradient(135deg, #a40011, #c81623);
  color: #fff;
}
.org-btn--primary:hover {
  background: linear-gradient(135deg, #8c0210, #b5121f);
}
.org-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.org-alert {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
  padding: 10px 14px;
  border: 1px solid #f0c8c8;
  border-radius: 10px;
  background: #fdf3f3;
  color: #a12b2b;
  font-size: 12px;
}
.org-alert button {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: #a12b2b;
  text-decoration: underline;
  cursor: pointer;
}
.org-empty {
  display: flex;
  min-height: 360px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  border: 1px dashed var(--color-border);
  border-radius: 16px;
  background: #fff;
  color: var(--color-muted);
  font-size: 13px;
  text-align: center;
}
.org-empty small {
  max-width: 380px;
  font-size: 11px;
  line-height: 1.8;
}
.org-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: #f2eef0;
  color: #7d6f75;
  font-size: 11px;
}
.org-badge--admin {
  background: #fbeff1;
  color: var(--color-brand);
}
.org-badge--manager {
  background: #eef4fb;
  color: #2f6395;
}
.org-scope {
  margin-left: 8px;
  color: #a59aa3;
  font-size: 11px;
  font-style: normal;
}
.org-stage-wrap {
  position: relative;
}
.org-viewport {
  position: relative;
  overflow: hidden;
  height: min(72vh, 720px);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background-color: #fbfbfc;
  background-image: radial-gradient(#e6e2e4 1px, transparent 1px);
  background-size: 18px 18px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.org-viewport:active {
  cursor: grabbing;
}
.org-canvas {
  position: absolute;
  inset: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.org-hint {
  margin: 8px 2px 0;
  color: #a59aa3;
  font-size: 11px;
}
.org-edges {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.org-edges path {
  fill: none;
  stroke: #e0d6da;
  stroke-width: 1.6;
}
.org-node {
  position: absolute;
  padding: 0 0 8px;
  border: 1px solid #e8e1e4;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(50, 24, 34, 0.06);
  transition: box-shadow 0.18s ease, border-color 0.18s ease;
}
.org-node:hover {
  border-color: #e2c3c9;
  box-shadow: 0 10px 22px rgba(50, 24, 34, 0.1);
}
.org-node.is-match {
  border-color: var(--color-brand);
  box-shadow: 0 0 0 2px rgba(164, 0, 17, 0.14);
}
.org-node__head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 10px;
  border-bottom: 1px solid #f2eef0;
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.org-node__head:active {
  cursor: grabbing;
}
.org-node__grip {
  color: #cfc4c9;
  font-size: 9px;
  letter-spacing: -1px;
}
.org-node__head strong {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}
.org-node__fold {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 5px;
  border: 1px solid #eee7ea;
  border-radius: 999px;
  background: #fff;
  color: #8d777c;
  font-size: 10px;
  cursor: pointer;
}
.org-node__members {
  margin: 0;
  padding: 7px 10px 2px;
  max-height: 84px;
  overflow-y: auto;
  list-style: none;
  display: grid;
  gap: 4px;
  align-content: start;
}
.org-node__members::-webkit-scrollbar {
  width: 3px;
}
.org-node__members::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: #e4dcdf;
}
.org-node__members li {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: #4a4448;
}
.org-node__members em {
  padding: 1px 6px;
  border-radius: 999px;
  background: #fbeff1;
  color: #a4566a;
  font-size: 10px;
  font-style: normal;
}
.org-node__empty {
  margin: 0;
  padding: 10px 10px 4px;
  color: #b3a9ae;
  font-size: 11px;
}
.org-node__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 0;
}
.org-node__actions button {
  display: inline-flex;
  width: 100%;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 3px 7px;
  border: 0;
  border-radius: 999px;
  background: #f8f4f5;
  color: #7d6f75;
  font-size: 10px;
  cursor: pointer;
}
.org-node__actions button:hover {
  background: #fbe9ec;
  color: var(--color-brand);
}
.org-menu__backdrop {
  position: fixed;
  z-index: 139;
  inset: 0;
}
.org-menu {
  position: fixed;
  z-index: 140;
  min-width: 164px;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 12px 30px rgba(42, 34, 38, 0.14);
}
.org-menu button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #4a4448;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.org-menu button:hover:not(:disabled) {
  background: #fdf3f4;
  color: var(--color-brand);
}
.org-menu button:disabled {
  color: #c3b9be;
  cursor: default;
}
.org-menu .org-menu__danger:hover:not(:disabled) {
  background: #fdecec;
  color: #c02b2b;
}
.org-people {
  margin: 0;
  padding: 0;
  max-height: 168px;
  overflow-y: auto;
  list-style: none;
  display: grid;
  gap: 2px;
}
.org-people li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  background: #fbf8f9;
  font-size: 12px;
  color: #4a4448;
}
.org-people em {
  padding: 1px 6px;
  border-radius: 999px;
  background: #fbeff1;
  color: #a4566a;
  font-size: 10px;
  font-style: normal;
}
.org-people li button {
  margin-left: auto;
  padding: 3px 10px;
  border: 1px solid #f0d6da;
  border-radius: 999px;
  background: #fff;
  color: #b5333f;
  font-size: 10px;
  cursor: pointer;
}
.org-people li button:hover:not(:disabled) {
  background: #fdeef0;
}
.org-people__empty {
  justify-content: center;
  color: #a89ea3;
  font-size: 11px;
}
.org-modal__label {
  margin: 6px 0 0;
  color: #8d8085;
  font-size: 11px;
}
.org-zoom {
  position: absolute;
  right: 14px;
  bottom: 14px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(4px);
}
.org-zoom button {
  display: inline-flex;
  height: 26px;
  min-width: 26px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #6f6367;
  font-size: 11px;
  cursor: pointer;
}
.org-zoom button:hover {
  background: #f7eff1;
  color: var(--color-brand);
}
.org-zoom span {
  min-width: 44px;
  text-align: center;
  color: #7d6f75;
  font-size: 11px;
}
.org-zoom__fit {
  padding: 0 8px;
}
.org-modal {
  position: fixed;
  z-index: 130;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(28, 18, 24, 0.42);
}
.org-modal__card {
  width: min(420px, 100%);
  padding: 20px;
  border-radius: 16px;
  background: #fff;
}
.org-modal__card h3 {
  margin: 0 0 14px;
  font-size: 15px;
  font-weight: 600;
}
.org-input {
  width: 100%;
  box-sizing: border-box;
  margin-bottom: 10px;
  padding: 9px 12px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  font-size: 13px;
  outline: 0;
}
.org-input:focus {
  border-color: var(--color-brand);
}
.org-modal__warning {
  margin: 0 0 12px;
  color: #8c5b5b;
  font-size: 12px;
  line-height: 1.7;
}
.org-modal__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
.org-btn--danger {
  border-color: transparent;
  background: #fdeef0;
  color: #b5121f;
}
.org-btn--danger:hover {
  background: #fbdde1;
  border-color: transparent;
}
/* 组织管理区：邀请码 + 成员，上下排列 */
.org-manage {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 18px;
}
.org-manage__card {
  padding: 18px;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(44, 37, 48, 0.05);
}
.org-manage__card header h2 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 15px;
}
.org-manage__card header p {
  margin: 6px 0 14px;
  color: #8a8589;
  font-size: 12px;
  line-height: 1.6;
}
.org-invite-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.org-invite-bar__hint {
  margin: 0;
  color: #8a8589;
  font-size: 12px;
}
.org-invite-tabs {
  display: flex;
  gap: 6px;
  margin-top: 12px;
}
.org-invite-tabs button {
  padding: 5px 12px;
  border: 0;
  border-radius: 999px;
  background: #f1ecee;
  color: #6b626a;
  font-size: 12px;
  cursor: pointer;
}
.org-invite-tabs button.active {
  background: #2a2226;
  color: #fff;
}
.org-invite-list {
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.org-invite-list li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 9px 0;
  border-bottom: 1px solid #f2eef0;
}
.org-invite-list li:last-child {
  border-bottom: none;
}
.org-invite-list code {
  padding: 5px 12px;
  border-radius: 8px;
  background: #fbf3f4;
  border: 1px dashed #e3bfc6;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 14px;
  letter-spacing: 1.5px;
}
.org-invite-status {
  color: #8a8589;
  font-size: 12px;
}
.org-invite-list li.is-used .org-invite-status {
  color: #9a9298;
}
.org-invite-list li.is-used code {
  background: #f6f2f3;
  border-color: #e8e1e4;
  color: #8a8589;
}
.org-invite-list time {
  color: #b3aaaf;
  font-size: 11px;
  white-space: nowrap;
}
.org-invite-btns {
  display: flex;
  gap: 6px;
}
.org-member-list {
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 320px;
  overflow-y: auto;
}
.org-member-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  border-bottom: 1px solid #f2eef0;
  font-size: 13px;
}
.org-member-list li:last-child {
  border-bottom: none;
}
.org-member-list__name {
  font-weight: 500;
  color: #2c2530;
}
.org-member-list__meta {
  flex: 1;
  color: #8a8589;
  font-size: 12px;
}
.org-member-list__empty {
  justify-content: center;
  color: #8a8589;
}
.org-join {
  display: flex;
  gap: 8px;
  margin-top: 14px;
  width: min(360px, 100%);
}
.org-join .org-input {
  margin-bottom: 0;
}
.org-join__error {
  margin: 8px 0 0;
  color: #b5121f;
  font-size: 12px;
}
@media (max-width: 900px) {
  .org-viewport {
    height: 60vh;
  }
}
</style>
