<template>
  <div class="searchable-anchor" @focusout="leave">
    <input ref="input" role="combobox" autocomplete="off" :aria-label="label" :aria-expanded="open"
      aria-autocomplete="list" :disabled="disabled" :placeholder="placeholder" :value="displayValue"
      @focus="begin" @input="search($event.target.value)" @keydown.down.prevent="step(1)"
      @keydown.up.prevent="step(-1)" @keydown.enter.prevent="chooseActive" @keydown.esc.prevent="close" />
    <div v-if="open && !disabled" class="anchor-options" role="listbox" :aria-label="label">
      <button type="button" role="option" :aria-selected="!modelValue" class="anchor-clear"
        @mousedown.prevent @click="choose('')">清空选择</button>
      <button v-for="(option, index) in matches" :key="option.key" type="button" role="option"
        :aria-selected="option.key === modelValue" :class="{ active: index === active, selected: option.key === modelValue }"
        @mousedown.prevent @mouseenter="active = index" @click="choose(option.key)">
        {{ option.label }}
      </button>
      <span v-if="!matches.length" class="anchor-empty">没有匹配的点位</span>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  modelValue: String,
  options: { type: Array, default: () => [] },
  disabled: Boolean,
  label: { type: String, default: '搜索点位' },
  placeholder: { type: String, default: '输入名称或编号搜索' }
})
const emit = defineEmits(['update:modelValue', 'change'])
const input = ref(null)
const open = ref(false)
const query = ref('')
const active = ref(0)
const displayValue = computed(() => open.value ? query.value : props.options.find(option => option.key === props.modelValue)?.label || '')
const matches = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return props.options.filter(option => {
    const text = [option.label, option.facilityName, option.facilityId, option.code].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
})

function begin() {
  query.value = ''
  active.value = 0
  open.value = true
}
function search(value) {
  query.value = value
  active.value = 0
  open.value = true
}
function close() {
  open.value = false
}
function leave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) close()
}
function choose(value) {
  emit('update:modelValue', value)
  emit('change', value)
  close()
  input.value?.blur()
}
function step(direction) {
  if (!open.value) begin()
  else active.value = Math.max(0, Math.min(matches.value.length - 1, active.value + direction))
}
function chooseActive() {
  if (open.value && matches.value[active.value]) choose(matches.value[active.value].key)
}
watch(() => props.disabled, close)
watch(() => props.options, () => { active.value = 0 })
</script>

<style scoped>
.searchable-anchor { position: relative; min-width: 0; }
.searchable-anchor input { cursor: text; }
.anchor-options {
  position: absolute; z-index: 60; top: calc(100% + 4px); left: 0; right: 0;
  max-height: 280px; overflow: auto; padding: 4px;
  border: 1px solid #cad8e6; border-radius: 7px; background: #fff;
  box-shadow: 0 6px 18px #1737581f;
}
.anchor-options button {
  display: block; width: 100%; height: auto; min-height: 32px; padding: 7px 9px;
  border: 0; border-radius: 4px; background: transparent; color: #334b63;
  text-align: left; white-space: normal; line-height: 1.4;
}
.anchor-options button.active, .anchor-options button:hover { background: #edf5ff; }
.anchor-options button.selected { color: #1766c7; font-weight: 600; }
.anchor-options button.anchor-clear { color: #6d7f92; border-bottom: 1px solid #edf1f5; }
.anchor-empty { display: block; padding: 12px 9px; color: #718399; font-size: 12px; }
</style>
