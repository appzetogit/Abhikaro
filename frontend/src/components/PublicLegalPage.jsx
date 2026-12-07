import { useEffect, useState } from "react"
import api from "@/lib/api"

// Public (no login) page that renders admin-managed legal HTML, e.g. /delivery/legal/terms.
export default function PublicLegalPage({ endpoint, fallbackTitle }) {
  const [state, setState] = useState({ loading: true, title: fallbackTitle, content: "", error: "" })

  useEffect(() => {
    let alive = true
    api.get(endpoint)
      .then((res) => {
        const d = res.data?.data
        if (alive) setState({ loading: false, title: d?.title || fallbackTitle, content: d?.content || "", error: res.data?.success ? "" : "Unable to load." })
      })
      .catch(() => alive && setState((s) => ({ ...s, loading: false, error: "Unable to load. Please try again later." })))
    return () => { alive = false }
  }, [endpoint, fallbackTitle])

  useEffect(() => { document.title = state.title }, [state.title])

  const hasContent = state.content.replace(/<[^>]*>/g, "").trim()

  return (
    <div className="min-h-screen bg-white">
      <div className="border-b border-gray-200 px-4 py-4">
        <h1 className="max-w-4xl mx-auto text-lg md:text-xl font-bold text-gray-900">{state.title}</h1>
      </div>
      <div className="max-w-4xl mx-auto px-4 py-6 pb-12">
        {state.loading ? (
          <div className="py-10 text-center text-gray-600">Loading...</div>
        ) : state.error ? (
          <div className="py-10 text-center text-gray-600">{state.error}</div>
        ) : !hasContent ? (
          <div className="py-10 text-center text-gray-600">Nothing published yet.</div>
        ) : (
          <div
            className="prose prose-slate max-w-none prose-a:text-blue-700"
            dangerouslySetInnerHTML={{ __html: state.content }}
          />
        )}
      </div>
    </div>
  )
}
