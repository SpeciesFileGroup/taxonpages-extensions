<template>
  <VCard>
    <VCardHeader>
      <span>
        xeno-canto
        <span v-if="list.length">({{ pagination.total_results }})</span>
      </span>
    </VCardHeader>
    <VCardContent class="min-h-[6rem]">
      <ClientOnly>
        <VSpinner v-if="isLoading" />
      </ClientOnly>

      <div
        v-if="!isLoading && !list.length"
        class="text-xl text-center my-8"
      >
        {{ $t('common.no_records') }}
      </div>

      <template v-if="!isLoading && list.length">
        <div
          v-if="currentRecord"
          class="flex flex-col md:flex-row flex-wrap gap-4 justify-start"
        >
          <AudioPlayer :record="currentRecord" />
          <RecordInformation :record="currentRecord" />
        </div>

        <VTable class="my-4 overflow-x-auto">
          <VTableHeader>
            <VTableHeaderRow>
              <VTableHeaderCell class="w-2">
                {{ $t('panel.xeno_canto.audio') }}
              </VTableHeaderCell>
              <VTableHeaderCell class="w-2">
                {{ $t('panel.xeno_canto.taxon') }}
              </VTableHeaderCell>
              <VTableHeaderCell class="w-12">
                {{ $t('panel.xeno_canto.country') }}
              </VTableHeaderCell>
              <VTableHeaderCell>
                {{ $t('panel.xeno_canto.locality') }}
              </VTableHeaderCell>
              <VTableHeaderCell>
                {{ $t('panel.xeno_canto.author') }}
              </VTableHeaderCell>
              <VTableHeaderCell class="w-24">
                {{ $t('panel.xeno_canto.license') }}
              </VTableHeaderCell>
              <VTableHeaderCell class="w-2">
                {{ $t('panel.xeno_canto.page') }}
              </VTableHeaderCell>
            </VTableHeaderRow>
          </VTableHeader>
          <VTableBody>
            <VTableBodyRow
              v-for="item in list"
              :key="item.id"
              :class="[
                currentRecord.id === item.id && 'bg-primary-color bg-opacity-20'
              ]"
            >
              <VTableBodyCell>
                <ButtonPlay @click="() => (currentRecord = item)" />
              </VTableBodyCell>
              <VTableBodyCell>{{ getRecordTaxonName(item) }}</VTableBodyCell>
              <VTableBodyCell>{{ item.cnt }}</VTableBodyCell>
              <VTableBodyCell>{{ item.loc }}</VTableBodyCell>
              <VTableBodyCell>{{ item.rec }}</VTableBodyCell>
              <VTableBodyCell>
                <a
                  :href="item.lic"
                  target="_blank"
                  rel="noopener"
                >
                  <img
                    v-if="isCreativeCommons(item.lic)"
                    :src="getCCLicenseFromUrl(item.lic)"
                    :alt="$t('panel.xeno_canto.cc_license')"
                  />
                  <span v-else>{{ item.lic }}</span>
                  <span class="sr-only">{{ $t('common.opens_new_window') }}</span>
                </a>
              </VTableBodyCell>
              <VTableBodyCell>
                <a
                  :href="item.url"
                  target="_blank"
                  rel="noopener"
                >
                  {{ $t('panel.xeno_canto.link') }}
                  <span class="sr-only">{{ $t('common.opens_new_window') }}</span>
                </a>
              </VTableBodyCell>
            </VTableBodyRow>
          </VTableBody>
        </VTable>
        <VPagination
          v-if="list.length"
          class="mt-4"
          v-model="pagination.page"
          :total="pagination.total_results"
          :per="pagination.per_page"
          @select="
            (value) => {
              loadRecords({ page: value, taxon: props.taxon })
            }
          "
        />
      </template>
    </VCardContent>
  </VCard>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import ButtonPlay from './components/ButtonPlay.vue'
import AudioPlayer from './components/AudioPlayer/AudioPlayer.vue'
import RecordInformation from './components/RecordInformation.vue'

const MIN_PER_PAGE = 50
const MAX_PER_PAGE = 500

const props = defineProps({
  taxon: {
    type: Object,
    required: true
  },

  apiKey: {
    type: String,
    default: undefined
  },

  group: {
    type: String,
    default: undefined,
    validator(value) {
      return ['bird', 'grasshoppers', 'bats'].includes(value)
    }
  },

  perPage: {
    type: Number,
    default: MIN_PER_PAGE
  },

  apiUrl: {
    type: String,
    default: 'https://xeno-canto.org/api/3/recordings'
  }
})

const currentPage = ref(1)
const currentRecord = ref(null)
const list = ref([])
const isLoading = ref(true)
const pagination = ref({
  page: 1,
  per_page: MAX_PER_PAGE,
  total_results: 0
})

const perPage = computed(() => {
  if (props.perPage < MIN_PER_PAGE) {
    return MIN_PER_PAGE
  } else if (props.perPage > MAX_PER_PAGE) {
    return MAX_PER_PAGE
  } else {
    return props.perPage
  }
})

function getRecordTaxonName(record) {
  return [record.gen, record.sp, record.ssp].filter(Boolean).join(' ')
}

function buildQuery(taxon) {
  const name = taxon.expanded_name.replace(/\s*\([^)]+\)/g, '')
  const [genus, species, subspecies] = name.trim().split(/\s+/)

  const parts = [`gen:${genus}`]

  if (species) {
    parts.push(`sp:${species}`)
  }

  if (subspecies) {
    parts.push(`ssp:${subspecies}`)
  }

  if (props.group) {
    parts.push(`grp:${props.group}`)
  }

  return parts.join('+')
}

async function loadRecords({ taxon, page = 1 }) {
  isLoading.value = true
  list.value = []

  const payload = {
    query: buildQuery(taxon),
    per_page: perPage.value,
    page
  }

  if (props.apiKey) {
    payload.key = props.apiKey
  }

  try {
    const response = await fetch(
      `${props.apiUrl}?${new URLSearchParams(payload)}`
    )
    const data = await response.json()

    list.value = data?.recordings || []
    currentRecord.value = list.value[0]

    pagination.value = {
      page: Number(data.page),
      per_page: perPage.value,
      total_results: Number(data.numRecordings)
    }
  } finally {
    isLoading.value = false
  }
}

onMounted(() => {
  loadRecords({ taxon: props.taxon, page: currentPage.value })
})

function makeCCImgUrl(license) {
  return `http://mirrors.creativecommons.org/presskit/buttons/80x15/svg/${license}.svg`
}

function isCreativeCommons(url) {
  return url.includes('creativecommons')
}

function getCCLicenseFromUrl(url) {
  const regex = /licenses\/([a-z-]+)\/\d+\.\d+/
  const match = url.match(regex)

  if (!match) return null

  const [_, license] = match

  return makeCCImgUrl(license)
}
</script>
