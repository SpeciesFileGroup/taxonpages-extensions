<template>
  <VCard v-if="scrutinies.length">
    <VCardHeader>Scrutiny</VCardHeader>
    <VCardContent>
      <ul class="text-sm">
        <li v-for="item in scrutinies">
          {{ item.value
          }}{{ item.value[item.value.length - 1] === '.' ? '' : '.' }}
          {{
            item.citations
              ?.map((citation) => citation.citation_source_body)
              .join('; ')
          }}
          <span
            v-if="item.updated_at"
            class="text-xs text-gray-500"
          >
            ({{ formatDate(item.updated_at) }})
          </span>
        </li>
      </ul>
    </VCardContent>
  </VCard>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { makeAPIRequest } from '@/utils'

const props = defineProps({
  taxonId: {
    type: Number,
    required: true
  },

  // The controlled vocabulary term of scrutinies in the TaxonWorks project.
  scrutinyTermId: {
    type: [Number, String],
    default: undefined
  }
})

const scrutinies = ref([])

onMounted(() => {
  if (!props.scrutinyTermId) return

  const payload = {
    attribute_subject_id: props.taxonId,
    controlled_vocabulary_term_id: props.scrutinyTermId
  }

  makeAPIRequest
    .get('/data_attributes.json', { params: payload })
    .then(async (response) => {
      scrutinies.value = response.data
      scrutinies.value.forEach((scrutiny) => getCitationsFor(scrutiny))
    })
})

function formatDate(date) {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  })
}

function getCitationsFor(scrutiny) {
  const payload = {
    citation_object_id: scrutiny.id,
    citation_object_type: 'DataAttribute'
  }

  makeAPIRequest
    .get('/citations.json', { params: payload })
    .then((response) => {
      scrutiny.citations = response.data
    })
}
</script>