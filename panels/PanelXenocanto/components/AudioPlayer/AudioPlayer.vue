<template>
  <div class="flex gap-4">
    <div class="bg-base-background p-4 flex flex-col gap-4">
      <VButton
        v-if="!isPlaying"
        class="rounded-full px-6 py-6 w-8 h-8"
        primary
        :aria-label="$t('panel.xeno_canto.play')"
        @click="play"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          stroke-width="1.5"
          stroke="currentColor"
          class="size-8"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z"
          />
        </svg>
      </VButton>
      <VButton
        v-else
        class="rounded-full px-6 py-6 w-8 h-8"
        primary
        :aria-label="$t('panel.xeno_canto.pause')"
        @click="stop"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          stroke-width="1.5"
          stroke="currentColor"
          class="size-8"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M15.75 5.25v13.5m-7.5-13.5v13.5"
          />
        </svg>
      </VButton>
      <AudioTime
        class="text-xs text-center"
        :duration="audioDuration"
        :current="currentTime"
      />
    </div>
    <div class="flex flex-col justify-between">
      <img
        :src="record.sono.small"
        :alt="$t('panel.xeno_canto.sonogram')"
      />
      <AudioProgress
        :current="currentTime"
        :duration="audioDuration"
        @update="setTimePosition"
      />
    </div>
    <audio
      :src="audioUrl"
      preload="none"
      ref="audioRef"
      @playing="() => (isPlaying = true)"
      @pause="() => (isPlaying = false)"
      @timeupdate="handleUpdate"
      @loadedmetadata="handleLoadedMetadata"
    />
  </div>
</template>

<script setup>
import { ref, watch, nextTick } from 'vue'
import AudioProgress from './AudioProgress.vue'
import AudioTime from './AudioTime.vue'

const props = defineProps({
  record: {
    type: Object,
    required: true
  }
})

const audioRef = ref(null)
const isPlaying = ref(false)
const audioDuration = ref(convertToSeconds(props.record.length) || 0)
const currentTime = ref(0)
const audioUrl = ref(getAudioLink(props.record))

watch(
  () => props.record.id,
  () => {
    audioDuration.value = convertToSeconds(props.record.length)
    currentTime.value = 0
    audioUrl.value = getAudioLink(props.record)

    nextTick(() => {
      audioRef.value.play()
    })
  }
)

function getAudioLink(record) {
  const string = record.sono.small || record.osci.small
  const regex = /uploaded\/([^\/]+)\//
  const match = string.match(regex)

  if (match) {
    const [_, id] = match

    return `//xeno-canto.org/sounds/uploaded/${id}/${record['file-name']}`
  } else {
    return record.file
  }
}

function play() {
  audioRef.value.play()
}

function stop() {
  audioRef.value.pause()
}

function setTimePosition(time) {
  audioRef.value.pause()
  currentTime.value = time
  audioRef.value.currentTime = time
  nextTick(() => {
    audioRef.value.play()
  })
}

function convertToSeconds(time) {
  if (!time || typeof time !== 'string') return 0

  const parts = time.split(':').map(Number)

  if (parts.some(isNaN)) return 0

  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]

  return parts[0] || 0
}

function handleLoadedMetadata(e) {
  if (e.target.duration && isFinite(e.target.duration)) {
    audioDuration.value = e.target.duration
  }
}

function handleUpdate(e) {
  currentTime.value = e.target.currentTime
}
</script>
