---
layout: false
title: Label maker
---

<script setup>
import { defineAsyncComponent } from "vue"
const Maker = defineAsyncComponent(() => import("./.vitepress/Maker.vue"))
</script>

<ClientOnly><Maker /></ClientOnly>
