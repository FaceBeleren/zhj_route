<template>
  <span class="parameter-help" tabindex="0" role="img" :aria-label="name + '说明：' + text" :title="text">?</span>
</template>
<script setup>
defineProps({ name: { type: String, required: true }, text: { type: String, required: true } })
</script>
<style scoped>
.parameter-help { display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; margin-left:5px; border:1px solid #94a3b8; border-radius:50%; color:#64748b; background:#f8fafc; font-size:11px; font-weight:600; line-height:1; cursor:help; vertical-align:middle; }
.parameter-help:hover,.parameter-help:focus { color:#1565c0; border-color:#1565c0; outline:2px solid #dbeafe; }
</style>
