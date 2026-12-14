// Admin: everything waiting on a person, in one read-only call made when the
// panel loads, on Refresh, and never on a timer. Each item is counted in
// exactly one category, so the total never double-counts:
//   instagram    Instagram accounts waiting for a bio check
//   ambassador   Ambassador posts in the review queue (pending)
//   ambReports   approved Ambassador posts with unresolved reports
//   cards        Agent Cards with unresolved reports (one per card)
//   bulletin     City Bulletin posts/replies with unresolved reports (one each)
//   help         open Help Desk tickets
//   voting, vma  the existing voting-review and VMA counters, reused as is
// HT Guide credits are automatic and never need a person, so they aren't here.
import type { SupabaseDB, GameContent } from './config.ts'
import { adminListVmaPending } from './vma-voting.ts'
import { adminListCampaignProofs } from './vote-campaign.ts'

const ROWS = 3
const head = { count: 'exact' as const, head: true }

async function names(supabase: SupabaseDB, nos: string[]) {
  const list = [...new Set(nos.filter(Boolean))]
  if (!list.length) return new Map<string, string>()
  const { data } = await supabase.from('rc_players').select('agent_no, codename').in('agent_no', list)
  return new Map<string, string>((data || []).map((p: any) => [p.agent_no, p.codename]))
}

export async function adminAttention(supabase: SupabaseDB, content: GameContent, _params: any) {
  const [igN, igRows, ambN, ambRows, ambRep, cardRep, bulRep, helpN, helpRows, vma, voting] = await Promise.all([
    supabase.from('rc_ambassador_accounts').select('id', head).eq('status', 'pending').eq('platform', 'ig'),
    supabase.from('rc_ambassador_accounts').select('id, agent_no, handle, requested_at, reviewed_at, created_at')
      .eq('status', 'pending').eq('platform', 'ig').order('requested_at', { ascending: true, nullsFirst: false }).limit(ROWS),
    supabase.from('rc_ambassador_posts').select('id', head).eq('status', 'pending'),
    supabase.from('rc_ambassador_posts').select('id, agent_no, platform, owner_checked, created_at')
      .eq('status', 'pending').order('created_at', { ascending: true }).limit(ROWS),
    supabase.from('rc_ambassador_reports').select('post_id, created_at').is('resolved_at', null).limit(500),
    supabase.from('rc_card_reports').select('target_no, created_at').is('resolved_at', null).limit(500),
    supabase.from('rc_bulletin_reports').select('item_type, item_id, created_at').is('resolved_at', null).limit(500),
    supabase.from('rc_help_requests').select('id', head).eq('status', 'open'),
    supabase.from('rc_help_requests').select('id, agent_no, topic, created_at').eq('status', 'open').order('created_at', { ascending: true }).limit(ROWS),
    adminListVmaPending(supabase, content, { limit: 1, offset: 0 }).catch(() => null),
    adminListCampaignProofs(supabase, { status: 'review', reason: null, limit: 1, offset: 0 }).catch(() => null),
  ] as any)

  // Reported Ambassador posts: only approved ones (a pending post sits in the
  // review queue already, so it's counted there, not twice).
  const repPostIds = [...new Set((ambRep.data || []).map((r: any) => r.post_id))]
  const { data: repPosts } = repPostIds.length
    ? await supabase.from('rc_ambassador_posts').select('id, agent_no, platform').in('id', repPostIds).eq('status', 'approved')
    : { data: [] as any[] }
  const firstAt = (rows: any[], key: (r: any) => string) => {
    const m = new Map<string, string>()
    for (const r of rows || []) { const k = key(r); if (!m.has(k) || r.created_at < m.get(k)!) m.set(k, r.created_at) }
    return m
  }
  const ambRepAt = firstAt(ambRep.data, (r) => r.post_id)
  const cardAt = firstAt(cardRep.data, (r) => r.target_no)
  const bulAt = firstAt(bulRep.data, (r) => `${r.item_type}:${r.item_id}`)

  const nm = await names(supabase, [
    ...(igRows.data || []).map((r: any) => r.agent_no), ...(ambRows.data || []).map((r: any) => r.agent_no),
    ...(helpRows.data || []).map((r: any) => r.agent_no), ...(repPosts || []).map((r: any) => r.agent_no), ...cardAt.keys(),
  ])
  const reports = [
    ...(repPosts || []).map((p: any) => ({ kind: 'ambassador', agentNo: p.agent_no, codename: nm.get(p.agent_no) || null, platform: p.platform, at: ambRepAt.get(p.id) })),
    ...[...cardAt.entries()].map(([no, at]) => ({ kind: 'card', agentNo: no, codename: nm.get(no) || null, at })),
    ...[...bulAt.entries()].map(([k, at]) => ({ kind: 'bulletin', item: k.split(':')[0], at })),
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)))

  const counts = {
    instagram: igN.count || 0,
    ambassador: ambN.count || 0,
    ambReports: (repPosts || []).length,
    cards: cardAt.size,
    bulletin: bulAt.size,
    help: helpN.count || 0,
    vma: vma?.success ? Number(vma.pendingCount) || 0 : null,
    voting: voting?.success ? voting.queue || null : null,
  }
  return {
    success: true,
    counts,
    rows: {
      instagram: (igRows.data || []).map((r: any) => ({ id: r.id, agentNo: r.agent_no, codename: nm.get(r.agent_no) || null, handle: r.handle,
        at: r.requested_at || r.created_at, again: !!r.reviewed_at })),
      ambassador: (ambRows.data || []).map((r: any) => ({ id: r.id, agentNo: r.agent_no, codename: nm.get(r.agent_no) || null, platform: r.platform,
        ownerChecked: r.owner_checked === true, at: r.created_at })),
      help: (helpRows.data || []).map((r: any) => ({ id: r.id, agentNo: r.agent_no, codename: nm.get(r.agent_no) || null, topic: r.topic, at: r.created_at })),
      reports: reports.slice(0, ROWS),
    },
  }
}

/** Admin: open Help Desk tickets, read-only (replies stay in the game's Help
 *  inbox, signed in as the help owner). No screenshots or diagnostics here. */
export async function adminHelpTickets(supabase: SupabaseDB, _params: any) {
  const { data, error } = await supabase.from('rc_help_requests')
    .select('id, agent_no, topic, message, status, created_at, replied_at').eq('status', 'open')
    .order('created_at', { ascending: true }).limit(50)
  if (error) return { success: false, error: 'unavailable' }
  const nm = await names(supabase, (data || []).map((r: any) => r.agent_no))
  return {
    success: true,
    tickets: (data || []).map((r: any) => ({ id: r.id, agentNo: r.agent_no, codename: nm.get(r.agent_no) || null, topic: r.topic,
      message: String(r.message || '').slice(0, 280), createdAt: r.created_at, repliedAt: r.replied_at })),
  }
}
