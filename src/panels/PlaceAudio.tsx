import { useEffect, useState } from 'react'

type Props = {
  text: string
}

export function PlaceAudio({ text }: Props) {
  const [speaking, setSpeaking] = useState(false)
  const [paused, setPaused] = useState(false)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    return () => {
      window.speechSynthesis?.cancel()
    }
  }, [])

  if (!text.trim() || typeof window === 'undefined' || !window.speechSynthesis) return null

  return (
    <div className="place-audio">
      <button
        type="button"
        onClick={() => {
          if (speaking && !paused) {
            window.speechSynthesis.pause()
            setPaused(true)
            return
          }
          if (paused) {
            window.speechSynthesis.resume()
            setPaused(false)
            return
          }
          const utterance = new SpeechSynthesisUtterance(text)
          utterance.rate = reduced ? 0.95 : 1
          utterance.onend = () => {
            setSpeaking(false)
            setPaused(false)
          }
          window.speechSynthesis.speak(utterance)
          setSpeaking(true)
          setPaused(false)
        }}
      >
        {speaking && !paused ? 'Pause audio' : paused ? 'Resume audio' : 'Play place audio'}
      </button>
    </div>
  )
}
