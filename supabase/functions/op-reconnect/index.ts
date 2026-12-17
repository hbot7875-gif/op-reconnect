// Op: Reconnect — standalone game backend. Runs beside arirang-btsbackend
// against the same database; mirrors its serve/CORS/dispatch conventions but
// stays small and modular (every file under ~300 lines).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.110.0'
import { gameStateGuard } from './lib/game-state-guard-store.ts'
import { changesState } from './lib/game-state-guard.js'
import { getGameState, joinGame, startDistrict, setMode, updateCodename, adminLaunchDefuse, extendDistrictDeadline, resetLapsedDistrict, prepareDistrictStart, getAgent, getPlayer } from './lib/handlers.ts'
import { getQuestInvite, resolveQuestInvite, joinQuestByInvite, saveQuestInvite, listSavedQuestInvites, removeSavedQuestInvite, dismissSavedInviteAlert, clearQuestInvite } from './lib/quest-invites.ts'
import { registerAgent, loginAgent, logoutAgent, checkHandle, checkSessionState } from './lib/auth.ts'
import { setSocialIdentity } from './lib/social-identity.ts'
import { stripSocial } from './lib/social-identity-rules.js'
import { getAccount, updateEmail, updateXHandle, changePassword, generateScrobblePin, getWebhookPin, setStreamSource, setAppearOffline, setFriendReminders, retireAccount } from './lib/settings.ts'
import { requestPasswordReset, resetPassword } from './lib/recovery.ts'
import { handleWebScrobblerWebhook, handleListenBrainzLike } from './lib/scrobble-inbound.ts'
import { placeItem, useItem } from './lib/items.ts'
import { getSignalLog, getMySelfCheck } from './lib/signal-log.ts'
import { getPublicStats } from './lib/public.ts'
import { getMamaLive, adminSetMamaLive } from './lib/mama-live.ts'
import { isAdminAuthorized } from './lib/spotify-shared.ts'
import { spotifyAuthUrl, spotifyExchangeCode, getSpotifyConnection, disconnectSpotify } from './lib/spotify-oauth.ts'
import {
  refreshBTSCatalog, getBTSCatalog, searchBTSTracks, resolveMoreCatalog, addPlaylistToCatalog,
  addCatalogSongManual, patchCatalogSongIsrc, bulkFetchIsrcs, addAlbumToCatalog, getCatalogAlbums,
  removeCatalogAlbum,
} from './lib/spotify-catalog.ts'
import { importFillerPlaylist, addFillerManual, getFillerLibrary, removeFiller } from './lib/spotify-filler.ts'
import { generatePlaylist, validatePlaylist, validatePlaylistFromTracks, getAlpacaOptions, generateAlpaca, previewAlpaca, adminDeleteAlpacaPlaylist } from './lib/candy-star.ts'
import { amIPlaylistMaker, deleteCandyPlaylist, getCandyPlaylistLibrary, getPlaylistMakerHub, setCandyPlaylistSaved, shareCandyPlaylist, reportCandyPlaylist } from './lib/playlist-vault.ts'
import { adminGetActiveDefuse, getDefuseMessages, sendDefuseMessage, getRedZoneDefence, getRedZoneNotStreamed } from './lib/bomb.ts'
import { adminCreateBroadcast, adminListBroadcasts, adminDeleteBroadcast } from './lib/broadcasts.ts'
import { adminGiveawayGet, adminGiveawayPrepare, adminGiveawayFreeze, adminGiveawayWheel, adminGiveawayDraw } from './lib/giveaway.ts'
import { adminDeleteAgent, adminGetAgent, adminGetAgentTracks, adminScanAltAccounts, adminResetAgentXp, adminDeleteInactiveAgents, sendInactiveReminders, adminListAgents } from './lib/admin-agent.ts'
import { adminCaptureStreamSources, adminSyncAllStreams } from './lib/sync-all.ts'
import { sweepStorageDeletions } from './lib/proof-retention.ts'
import { startLeave, endLeave } from './lib/leave.ts'
import { adminListLeaves, adminCleanupPreview, adminListReconnectQuests, adminGetReconnectQuest } from './lib/admin-readonly.ts'
import { adminAttention, adminHelpTickets } from './lib/admin-attention.ts'
import { getQuestSkipQuote, skipQuest } from './lib/quest-skip.ts'
import { adminListGoals, adminAddGoal, adminUpdateGoal, adminDeleteGoal } from './lib/goals.ts'
import {
  getReconnectMission, getInviteCandidates, openReconnectMission,
  inviteReconnectMission, removeReconnectParticipant, respondReconnectInvite, adminAutoAssignMissions,
  getMyInvites, sendReconnectMessage, leaveRecruitTeam, submitReconnectMissionCipherAnswer, answerReconnectSharedTrack,
  adminListStuckReconnects, adminPairReconnect, setReconnectMatchAlert,
  getTeamBoostStatus, pickTeamBoostGoals,
} from './lib/reconnect-missions.ts'
import { submitReconnectPuzzleAnswer } from './lib/reconnect-puzzle.ts'
import { getLeaderboard } from './lib/leaderboard.ts'
import { setEquippedBadge, getBadgeCollection, setAvatarCrop } from './lib/badge-profile.ts'
import {
  getAgentCard, getCreatorWorks, getMyCreator, saveAgentCard, reportAgentCard, inviteByCard, blockAgent, unblockAgent, listBlockedAgents,
  adminCardReports, adminModerateCard,
} from './lib/agent-card.ts'
import { getMyReferrals, getMyTags, setCardTags, adminReferrals, adminReferralDecide, ackTagRewards } from './lib/referrals.ts'
import { getMyGuide, setGuideOptin, adminGuides, adminGuideRemove } from './lib/guide.ts'
import {
  getMyAmbassador, removeMyAmbassadorPost, addAmbassadorAccount, verifyXAccount, requestAmbassadorRecheck, removeAmbassadorAccount, submitAmbassadorPost,
  getAmbassadorHub, reportAmbassadorPost, adminAmbassador, adminAmbassadorDecide, adminAmbassadorAccount, adminAmbassadorReviewAll,
} from './lib/ambassador.ts'
import { getFriends, friendAction, sendFriendSignal, thankFriendSignals } from './lib/friends.ts'
import { wocInviteFriends, wocInviteFriend, backupAskFriends, backupAskFriend, backupAskStatus, friendBackupDetail } from './lib/friends-invites.ts'
import {
  getBulletin, getBulletinCompose, postBulletin, editBulletinPost, removeBulletinPost, bulletinInterest, getBulletinInterest,
  getBulletinThread, replyBulletin, removeBulletinReply, resolveBulletinPost, reportBulletin, resumeBulletinDelivery,
  deliverPlanLater, adminBulletin, adminModerateBulletin,
} from './lib/bulletin.ts'
import { getCityNews } from './lib/feed.ts'
import {
  isBadgeEditor, amIBadgeEditor, getBadgeVault, addBadgeArt, setBadgeArtActive,
  deleteBadgeArt, undoBadgeArtUpload,
} from './lib/badge-admin.ts'
import { getMagicShop, buyWings, claimTicket } from './lib/magic-shop.ts'
import { feedCharge, setAutoFeed, getAgentCharge, useLitEra, claimBirthdayGift } from './lib/agent-charge.ts'
import { submitSuggestion } from './lib/suggestions.ts'
import { loadContent } from './lib/config.ts'
import { trackEngagement, adminGetEngagementReport } from './lib/engagement.ts'
import { getVmaStatus, logVmaVote, adminListVmaPending, adminReviewVmaVote } from './lib/vma-voting.ts'
import { getBackupStatus, listOpenBackupRequests, openBackupRequest, joinBackupRequest, leaveBackupHelper, closeMyBackupRequest } from './lib/backup-pass.ts'
import { getHelpingZone } from './lib/helping-zone.ts'
import { guideHomeBaseAgent, guideHomeBaseList } from './lib/guide-home-base.ts'
import { guideHelpStart, guideHelpRequest, guideHelpAct, guideHelpChat, guideHelpSend, guideHelpPass, guideHelpReport } from './lib/guide-help.ts'
import { getChestStatus, openChest } from './lib/supply-chest.ts'
import { getCommunityChestStatus, openCommunityChest } from './lib/vma-community-chest.ts'
import { createShareSnapshot, getPublicShareSnapshot, shareImageResponse, attachShareImage, getBadgeShareStory } from './lib/share-snapshots.ts'
import { getQuestShareSource, getInviteReasons } from './lib/reconnect-missions.ts'
import { getDistrictPresence, getWardRoster, sendDistrictMessage } from './lib/district-presence.ts'
import { approveQueue, cancelQueue, allowAutoJoin, dismissQueueNotes } from './lib/quest-queue.ts'
import { getRecelebrateState, issuePartyPass, startTeamChoice, chooseTeam } from './lib/recelebrate.ts'
import { getRecelebrateBattle, claimRecelebrateAfterParty } from './lib/recelebrate-battle.ts'
import { pingRecelebratePresence } from './lib/recelebrate-presence.ts'
import { getRecelebrateMessages, sendRecelebrateMessage } from './lib/recelebrate-chat.ts'
import {
  getVotingStatus, getPublicBattle, submitMnetProof, submitXProof, setXHandle, removeXHandle, openVotingGift,
  requestXReplacement, adminListXReplacements, adminDecideXReplacement,
  startVotingTeamChoice, chooseVotingTeam, claimBattleGift, claimBattleWinner,
  adminListCampaignProofs, adminRecordCampaignChecks, adminReviewCampaignProof, cronVotePulse, cronMnetVerifyKick,
  getBattleTeam, setBattleInstagram, getBattleChat, sendBattleChat, reactBattleChat, reportBattleChat, muteBattleChat,
  adminListBattleChat, adminModerateBattleChat,
} from './lib/vote-campaign.ts'
import { getDearDiary, getDearDiaryArchive, getDearDiaryPreference, keepDearDiaryMoment, saveDearDiaryDecorations, saveDearDiaryNote, saveDearDiaryTheme } from './lib/dear-diary.ts'
import { runAmiState, runAmiCreateRoom, runAmiJoinRoom, runAmiWatchRoom, runAmiLeaveRoom, runAmiStart, runAmiAct, runAmiChat, cronRunAmiSweep, runAmiTesters, runAmiTesterAdd, runAmiTesterRemove } from './lib/run-ami.ts'
import { albumState, albumGift } from './lib/album.ts'
import { cronRaplineRefresh, getRaplineTracker } from './lib/rapline-tracker.ts'
import { cronMamaRankCheck, getMamaRanking } from './lib/mama-rank.ts'
import { settleCollectionXp } from './lib/collectible-settle.ts'
import { getWarLeaderboard, markWarUnlockSeen, markWarUnlockAction } from './lib/war-of-cards.ts'
import {
  getLibEvent, getLibPublic, libStartChoice, libChooseTeam, libSetChoeaedol, libSetRefCode, libSetPhoto, libFriendSearch, libFriendMark, adminLibOverview, adminLibConfig, adminLibInvite,
  getLibChat, getLibThanks, sendLibChat, reactLibChat, reportLibChat, getGdaMe, libPickWord, libAutoAssign, getLibParty, getLibRanks, getLibTeam, libSetSocials, getLibTeamHub, getLibInvites, pingLibPresence, getLibTeamUnread, getLibTeamChat, sendLibTeamChat, reactLibTeamChat, reportLibTeamChat, adminLibVetoWord, adminLibResults, adminLibApprove, adminLibWithdraw, cronLibTally, adminLibRunTally, adminLibChat, adminLibModerate, adminLibMute, adminLibRoom, adminLibStreaming, addLibPlaylist, removeLibPlaylist, lookupLibPlaylist, adminLibPlaylists, adminLibRemovePlaylist,
} from './lib/love-is-blind.ts'
import { submitHelpRequest, getMyHelpRequests, helpInbox, helpReply } from './lib/help.ts'
import { getDistrictContributions } from './lib/district-contributions.ts'

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Max-Age': '86400',
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data ?? { success: false, error: 'Handler returned no data' }), {
    headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
    status,
  })
}

type Handler = (supabase: unknown, params: Record<string, unknown>) => Promise<unknown>
// 'admin' is centrally gated below via SYNC_ADMIN_KEY (params.adminKey) — the
// same shared-secret pattern handlers.ts's adminLaunchDefuse already uses,
// just generalized to a route-table flag instead of repeating the check
// inside every one of the dozen-plus Candy Star admin handlers.
// 'badge' = a verified agent session PLUS membership of rc_config.badge_editors
// (AGENT000 always). It unlocks the Badge Vault routes and nothing else — it
// is deliberately not a general admin role. See lib/badge-admin.ts.
/** startDistrict's checks and frozen goals for an invite join that starts
 *  the district in the same transaction (rc_quest_join). */
function prepareStartFor(sb: any) {
  return async (agentNo: string, districtId: string) => {
    const [content, agent, player] = await Promise.all([loadContent(sb), getAgent(sb, agentNo), getPlayer(sb, agentNo)])
    if (!agent || !player) return { ok: false as const, error: 'not_joined' }
    const r = await prepareDistrictStart(sb, content, agent, player, districtId)
    return r.ok ? { ok: true as const, frozen: r.frozen, baseline: r.baseline } : { ok: false as const, error: r.error }
  }
}

interface Route { auth: 'public' | 'agent' | 'admin' | 'badge' | 'cron'; handler: Handler }

const ROUTES: Record<string, Route> = {
  ping: { auth: 'public', handler: async () => ({ success: true, pong: true, at: new Date().toISOString() }) },
  // Landing page. Aggregate counts only — never anything per-player.
  getPublicStats: { auth: 'public', handler: (sb, p) => getPublicStats(sb, p) },
  // MAMA 2026 live voting banner/popup state (lib/mama-live.ts) — read-only, no session.
  getMamaLive: { auth: 'public', handler: (sb, p) => getMamaLive(sb, p) },
  getPublicShareSnapshot: { auth: 'public', handler: (sb, p) => getPublicShareSnapshot(sb, p) },
  getQuestInvite: { auth: 'public', handler: (sb, p) => getQuestInvite(sb, p) },
  // MAMA Battle page + share poster: team totals only, from the shared cache.
  getPublicBattle: { auth: 'public', handler: (sb) => getPublicBattle(sb) },
  // Rap Line to 1B card on City: three tracks' Spotify totals, no player data.
  getRaplineTracker: { auth: 'public', handler: (sb) => getRaplineTracker(sb) },
  // LOVE IS BLIND? (Dec 3 event): schedule + team sizes for the public page.
  getLibPublic: { auth: 'public', handler: (sb) => getLibPublic(sb) },
  // Run before a session exists — issue or verify one, they don't need one yet.
  // Every one of these is rate-limited inside its own handler, since being
  // reachable without a token is exactly what makes them worth hammering.
  registerAgent: { auth: 'public', handler: (sb, p) => registerAgent(sb, p) },
  loginAgent: { auth: 'public', handler: (sb, p) => loginAgent(sb, p) },
  checkHandle: { auth: 'public', handler: (sb, p) => checkHandle(sb, p) },
  // Locked out by definition — a session is the thing they've lost.
  requestPasswordReset: { auth: 'public', handler: (sb, p) => requestPasswordReset(sb, p) },
  resetPassword: { auth: 'public', handler: (sb, p) => resetPassword(sb, p) },
  logoutAgent: { auth: 'agent', handler: (sb, p) => logoutAgent(sb, p) },
  // Settings screen
  getAccount: { auth: 'agent', handler: (sb, p) => getAccount(sb, p) },
  setAppearOffline: { auth: 'agent', handler: (sb, p) => setAppearOffline(sb, p) },
  setFriendReminders: { auth: 'agent', handler: (sb, p) => setFriendReminders(sb, p) },
  getWarLeaderboard: { auth: 'agent', handler: (sb, p) => getWarLeaderboard(sb, p) },
  markWarUnlockSeen: { auth: 'agent', handler: (sb, p) => markWarUnlockSeen(sb, p) },
  markWarUnlockAction: { auth: 'agent', handler: (sb, p) => markWarUnlockAction(sb, p) },
  getMamaRanking: { auth: 'agent', handler: (sb, p) => getMamaRanking(sb, p) },
  updateEmail: { auth: 'agent', handler: (sb, p) => updateEmail(sb, p) },
  updateXHandle: { auth: 'agent', handler: (sb, p) => updateXHandle(sb, p) },
  setSocialIdentity: { auth: 'agent', handler: (sb, p) => setSocialIdentity(sb, p) },
  changePassword: { auth: 'agent', handler: (sb, p) => changePassword(sb, p) },
  retireAccount: { auth: 'agent', handler: (sb, p) => retireAccount(sb, p) },
  // One load per agent at a time across instances, and a 30 s reuse of the
  // last good load (lib/game-state-guard.js). Sync bypasses the reuse only.
  getGameState: { auth: 'agent', handler: (sb, p) => gameStateGuard(sb).load(String(p.agentNo), { manual: !!p.manualSync }, () => getGameState(sb, p)) },
  getDearDiary: { auth: 'agent', handler: async (sb, p) => getDearDiary(sb, await loadContent(sb), p) },
  getDearDiaryArchive: { auth: 'agent', handler: async (sb, p) => getDearDiaryArchive(sb, await loadContent(sb), p) },
  getDearDiaryPreference: { auth: 'agent', handler: (sb, p) => getDearDiaryPreference(sb, p) },
  saveDearDiaryDecorations: { auth: 'agent', handler: (sb, p) => saveDearDiaryDecorations(sb, p) },
  saveDearDiaryNote: { auth: 'agent', handler: (sb, p) => saveDearDiaryNote(sb, p) },
  keepDearDiaryMoment: { auth: 'agent', handler: async (sb, p) => keepDearDiaryMoment(sb, await loadContent(sb), p) },
  saveDearDiaryTheme: { auth: 'agent', handler: (sb, p) => saveDearDiaryTheme(sb, p) },
  createShareSnapshot: { auth: 'agent', handler: (sb, p) => createShareSnapshot(sb, p) },
  attachShareImage: { auth: 'agent', handler: (sb, p) => attachShareImage(sb, p) },
  getBadgeShareStory: { auth: 'agent', handler: (sb, p) => getBadgeShareStory(sb, p) },
  getQuestShareSource: { auth: 'agent', handler: (sb, p) => getQuestShareSource(sb, p) },
  getDistrictPresence: { auth: 'agent', handler: async (sb, p) => getDistrictPresence(sb, await loadContent(sb), p) },
  getWardRoster: { auth: 'agent', handler: async (sb, p) => getWardRoster(sb, await loadContent(sb), p) },
  sendDistrictMessage: { auth: 'agent', handler: (sb, p) => sendDistrictMessage(sb, p) },
  trackEngagement: { auth: 'agent', handler: (sb, p) => trackEngagement(sb, p) },
  joinGame: { auth: 'agent', handler: (sb, p) => joinGame(sb, p) },
  // ARIRANG RE:CELEBRATE — Love Song, Party Pass, team choice (lib/recelebrate.ts).
  getRecelebrateState: { auth: 'agent', handler: (sb, p) => getRecelebrateState(sb, p) },
  issuePartyPass: { auth: 'agent', handler: (sb, p) => issuePartyPass(sb, p) },
  startTeamChoice: { auth: 'agent', handler: (sb, p) => startTeamChoice(sb, p) },
  chooseTeam: { auth: 'agent', handler: (sb, p) => chooseTeam(sb, p) },
  getRecelebrateBattle: { auth: 'agent', handler: (sb, p) => getRecelebrateBattle(sb, p) },
  claimRecelebrateAfterParty: { auth: 'agent', handler: (sb, p) => claimRecelebrateAfterParty(sb, p) },
  pingRecelebratePresence: { auth: 'agent', handler: (sb, p) => pingRecelebratePresence(sb, p) },
  getRecelebrateMessages: { auth: 'agent', handler: (sb, p) => getRecelebrateMessages(sb, p) },
  sendRecelebrateMessage: { auth: 'agent', handler: (sb, p) => sendRecelebrateMessage(sb, p) },
  // RUN AMI — LAST CARD (lib/run-ami.ts). Server-authoritative: every
  // player action is validated by run-ami-rules.js and lands through one
  // version-checked commit; responses are per-seat views (run-ami-view.js)
  // that never carry another seat's cards or any agent number.
  runAmiState: { auth: 'agent', handler: (sb, p) => runAmiState(sb, p) },
  runAmiCreateRoom: { auth: 'agent', handler: (sb, p) => runAmiCreateRoom(sb, p) },
  runAmiJoinRoom: { auth: 'agent', handler: (sb, p) => runAmiJoinRoom(sb, p) },
  runAmiWatchRoom: { auth: 'agent', handler: (sb, p) => runAmiWatchRoom(sb, p) },
  runAmiLeaveRoom: { auth: 'agent', handler: (sb, p) => runAmiLeaveRoom(sb, p) },
  runAmiStart: { auth: 'agent', handler: (sb, p) => runAmiStart(sb, p) },
  runAmiAct: { auth: 'agent', handler: (sb, p) => runAmiAct(sb, p) },
  // Room chat (lib/run-ami-chat-rules.js): same gate and seat check; never touches the game.
  runAmiChat: { auth: 'agent', handler: (sb, p) => runAmiChat(sb, p) },
  // The Album (lib/album.ts): your own covers, and sharing a copy of one.
  // Exactly-once rules (one goal cover and one gift each way per KST day)
  // live in the migration's RPCs, not here.
  albumState: { auth: 'agent', handler: (sb, p) => albumState(sb, p) },
  albumGift: { auth: 'agent', handler: (sb, p) => albumGift(sb, p) },
  // War of Cards testers (lib/run-ami-testers.js): AGENT000 only, checked there.
  runAmiTesters: { auth: 'agent', handler: (sb, p) => runAmiTesters(sb, p) },
  // Help portal (lib/help.ts): agents send and read; AGENT000 answers.
  submitHelpRequest: { auth: 'agent', handler: (sb, p) => submitHelpRequest(sb, p) },
  getMyHelpRequests: { auth: 'agent', handler: (sb, p) => getMyHelpRequests(sb, p) },
  helpInbox: { auth: 'agent', handler: (sb, p) => helpInbox(sb, p) },
  helpReply: { auth: 'agent', handler: (sb, p) => helpReply(sb, p) },
  // A restored district's "Your Contributions" (read-only, own data only).
  getDistrictContributions: { auth: 'agent', handler: (sb, p) => getDistrictContributions(sb, p) },
  runAmiTesterAdd: { auth: 'agent', handler: (sb, p) => runAmiTesterAdd(sb, p) },
  runAmiTesterRemove: { auth: 'agent', handler: (sb, p) => runAmiTesterRemove(sb, p) },
  startDistrict: { auth: 'agent', handler: (sb, p) => startDistrict(sb, p) },
  extendDistrictDeadline: { auth: 'agent', handler: (sb, p) => extendDistrictDeadline(sb, p) },
  resetLapsedDistrict: { auth: 'agent', handler: (sb, p) => resetLapsedDistrict(sb, p) },
  setMode: { auth: 'agent', handler: (sb, p) => setMode(sb, p) },
  updateCodename: { auth: 'agent', handler: (sb, p) => updateCodename(sb, p) },
  generateScrobblePin: { auth: 'agent', handler: (sb, p) => generateScrobblePin(sb, p) },
  getWebhookPin: { auth: 'agent', handler: (sb, p) => getWebhookPin(sb, p) },
  setStreamSource: { auth: 'agent', handler: (sb, p) => setStreamSource(sb, p) },
  startLeave: { auth: 'agent', handler: (sb, p) => startLeave(sb, p) },
  getQuestSkipQuote: { auth: 'agent', handler: (sb, p) => getQuestSkipQuote(sb, p) },
  skipQuest: { auth: 'agent', handler: (sb, p) => skipQuest(sb, p) },
  endLeave: { auth: 'agent', handler: (sb, p) => endLeave(sb, p) },
  placeItem: { auth: 'agent', handler: (sb, p) => placeItem(sb, p) },
  useItem: { auth: 'agent', handler: (sb, p) => useItem(sb, p) },
  getSignalLog: { auth: 'agent', handler: (sb, p) => getSignalLog(sb, p) },
  getMySelfCheck: { auth: 'agent', handler: (sb, p) => getMySelfCheck(sb, p) },
  getLeaderboard: { auth: 'agent', handler: (sb, p) => getLeaderboard(sb, p) },
  setEquippedBadge: { auth: 'agent', handler: async (sb, p) => setEquippedBadge(sb, await loadContent(sb), p) },
  setAvatarCrop: { auth: 'agent', handler: (sb, p) => setAvatarCrop(sb, p) },
  getBadgeCollection: { auth: 'agent', handler: (sb, p) => getBadgeCollection(sb, p) },
  // Agent Card (lib/agent-card.ts): loaded only when a card is opened.
  getAgentCard: { auth: 'agent', handler: async (sb, p) => getAgentCard(sb, await loadContent(sb), p) },
  getCreatorWorks: { auth: 'agent', handler: async (sb, p) => getCreatorWorks(sb, await loadContent(sb), p) },
  getMyCreator: { auth: 'agent', handler: (sb, p) => getMyCreator(sb, p) },
  // Community Tags · ARMY Connector (referrals.ts)
  getMyReferrals: { auth: 'agent', handler: (sb, p) => getMyReferrals(sb, p) },
  getMyTags: { auth: 'agent', handler: (sb, p) => getMyTags(sb, p) },
  setCardTags: { auth: 'agent', handler: (sb, p) => setCardTags(sb, p) },
  // Community Tags · HT Guide (guide.ts)
  getMyGuide: { auth: 'agent', handler: (sb, p) => getMyGuide(sb, p) },
  setGuideOptin: { auth: 'agent', handler: (sb, p) => setGuideOptin(sb, p) },
  // Community Tags · HT Ambassador (ambassador.ts)
  getMyAmbassador: { auth: 'agent', handler: (sb, p) => getMyAmbassador(sb, p) },
  ackTagRewards: { auth: 'agent', handler: (sb, p) => ackTagRewards(sb, p) },
  submitAmbassadorPost: { auth: 'agent', handler: (sb, p) => submitAmbassadorPost(sb, p) },
  removeMyAmbassadorPost: { auth: 'agent', handler: (sb, p) => removeMyAmbassadorPost(sb, p) },
  addAmbassadorAccount: { auth: 'agent', handler: (sb, p) => addAmbassadorAccount(sb, p) },
  verifyXAccount: { auth: 'agent', handler: (sb, p) => verifyXAccount(sb, p) },
  requestAmbassadorRecheck: { auth: 'agent', handler: (sb, p) => requestAmbassadorRecheck(sb, p) },
  removeAmbassadorAccount: { auth: 'agent', handler: (sb, p) => removeAmbassadorAccount(sb, p) },
  getAmbassadorHub: { auth: 'agent', handler: (sb, p) => getAmbassadorHub(sb, p) },
  reportAmbassadorPost: { auth: 'agent', handler: (sb, p) => reportAmbassadorPost(sb, p) },
  saveAgentCard: { auth: 'agent', handler: async (sb, p) => saveAgentCard(sb, await loadContent(sb), p) },
  inviteByCard: { auth: 'agent', handler: async (sb, p) => inviteByCard(sb, await loadContent(sb), p) },
  reportAgentCard: { auth: 'agent', handler: (sb, p) => reportAgentCard(sb, p) },
  blockAgent: { auth: 'agent', handler: (sb, p) => blockAgent(sb, p) },
  unblockAgent: { auth: 'agent', handler: (sb, p) => unblockAgent(sb, p) },
  listBlockedAgents: { auth: 'agent', handler: (sb, p) => listBlockedAgents(sb, p) },
  // Friends (lib/friends.ts): loaded only when the Pack's Friends section is shown.
  getFriends: { auth: 'agent', handler: async (sb, p) => getFriends(sb, await loadContent(sb), p) },
  friendAction: { auth: 'agent', handler: (sb, p) => friendAction(sb, p) },
  // Friends Phase 2: one-tap Friend Signals and 💜 Thanks.
  sendFriendSignal: { auth: 'agent', handler: async (sb, p) => sendFriendSignal(sb, await loadContent(sb), p) },
  thankFriendSignals: { auth: 'agent', handler: (sb, p) => thankFriendSignals(sb, p) },
  // Friends Phase 3: War of Cards invite (from the room) and Backup Pass ask.
  wocInviteFriends: { auth: 'agent', handler: (sb, p) => wocInviteFriends(sb, p) },
  wocInviteFriend: { auth: 'agent', handler: (sb, p) => wocInviteFriend(sb, p) },
  backupAskFriends: { auth: 'agent', handler: (sb, p) => backupAskFriends(sb, p) },
  backupAskFriend: { auth: 'agent', handler: async (sb, p) => backupAskFriend(sb, await loadContent(sb), p) },
  backupAskStatus: { auth: 'agent', handler: (sb, p) => backupAskStatus(sb, p) },
  friendBackupDetail: { auth: 'agent', handler: async (sb, p) => friendBackupDetail(sb, await loadContent(sb), p) },
  // City News (lib/feed.ts): the full feed, a page at a time, loaded only
  // when See all is opened. The home card rides the normal poll.
  getCityNews: { auth: 'agent', handler: async (sb, p) => getCityNews(sb, await loadContent(sb), p) },
  // City Bulletin (lib/bulletin.ts): loaded only when the Bulletin is open.
  getBulletin: { auth: 'agent', handler: async (sb, p) => getBulletin(sb, await loadContent(sb), p) },
  getBulletinCompose: { auth: 'agent', handler: async (sb, p) => getBulletinCompose(sb, await loadContent(sb), p) },
  postBulletin: { auth: 'agent', handler: async (sb, p) => postBulletin(sb, await loadContent(sb), p) },
  editBulletinPost: { auth: 'agent', handler: (sb, p) => editBulletinPost(sb, p) },
  removeBulletinPost: { auth: 'agent', handler: (sb, p) => removeBulletinPost(sb, p) },
  bulletinInterest: { auth: 'agent', handler: async (sb, p) => bulletinInterest(sb, await loadContent(sb), p) },
  getBulletinInterest: { auth: 'agent', handler: async (sb, p) => getBulletinInterest(sb, await loadContent(sb), p) },
  // Queued to Join (lib/quest-queue.ts): the leader approves or cancels an
  // agent restoring another district; the asker allows auto-join for an
  // interest from before consent was asked; the bell notes are put aside.
  approveQueue: { auth: 'agent', handler: async (sb, p) => approveQueue(sb, await loadContent(sb), p) },
  cancelQueue: { auth: 'agent', handler: (sb, p) => cancelQueue(sb, p) },
  allowAutoJoin: { auth: 'agent', handler: (sb, p) => allowAutoJoin(sb, p) },
  dismissQueueNotes: { auth: 'agent', handler: (sb, p) => dismissQueueNotes(sb, p) },
  getBulletinThread: { auth: 'agent', handler: async (sb, p) => getBulletinThread(sb, await loadContent(sb), p) },
  replyBulletin: { auth: 'agent', handler: (sb, p) => replyBulletin(sb, p) },
  removeBulletinReply: { auth: 'agent', handler: (sb, p) => removeBulletinReply(sb, p) },
  resolveBulletinPost: { auth: 'agent', handler: (sb, p) => resolveBulletinPost(sb, p) },
  reportBulletin: { auth: 'agent', handler: (sb, p) => reportBulletin(sb, p) },
  resumeBulletinDelivery: { auth: 'agent', handler: async (sb, p) => resumeBulletinDelivery(sb, await loadContent(sb), p) },

  // ── Badge Vault (badge-admin.html) ──
  amIBadgeEditor:   { auth: 'agent', handler: (sb, p) => amIBadgeEditor(sb, p) },
  getBadgeVault:    { auth: 'badge', handler: (sb, p) => getBadgeVault(sb, p) },
  addBadgeArt:      { auth: 'badge', handler: (sb, p) => addBadgeArt(sb, p) },
  setBadgeArtActive:{ auth: 'badge', handler: (sb, p) => setBadgeArtActive(sb, p) },
  deleteBadgeArt:   { auth: 'badge', handler: (sb, p) => deleteBadgeArt(sb, p) },
  undoBadgeArtUpload:{ auth: 'badge', handler: (sb, p) => undoBadgeArtUpload(sb, p) },
  // BOTZ redesign Phase 2 — see lib/magic-shop.ts.
  getMagicShop: { auth: 'agent', handler: async (sb, p) => getMagicShop(sb, await loadContent(sb), p) },
  buyWings: { auth: 'agent', handler: async (sb, p) => buyWings(sb, await loadContent(sb), p) },
  claimTicket: { auth: 'agent', handler: async (sb, p) => claimTicket(sb, await loadContent(sb), p) },
  // BOTZ redesign Phase 3 — see lib/agent-charge.ts.
  feedCharge: { auth: 'agent', handler: (sb, p) => feedCharge(sb, String(p.agentNo || '').trim().toUpperCase(), Number(p.cells) || 0) },
  setAutoFeed: { auth: 'agent', handler: (sb, p) => setAutoFeed(sb, String(p.agentNo || '').trim().toUpperCase(), !!p.on) },
  getAgentCharge: { auth: 'agent', handler: async (sb, p) => getAgentCharge(sb, await loadContent(sb), String(p.agentNo || '').trim().toUpperCase()) },
  useLitEra: { auth: 'agent', handler: async (sb, p) => useLitEra(sb, await loadContent(sb), String(p.agentNo || '').trim().toUpperCase(), String(p.eraId || '')) },
  claimBirthdayGift: { auth: 'agent', handler: async (sb, p) => claimBirthdayGift(sb, await loadContent(sb), String(p.agentNo || '').trim().toUpperCase()) },
  // Reconnect goal (connect/invite co-op variants) — gates restoration now,
  // not a post-restoration bonus. All agent-scoped since eligibility is
  // always checked against the caller's own active district+frozen goal
  // (rc_player_districts), never anyone else's.
  getReconnectMission: { auth: 'agent', handler: async (sb, p) => getReconnectMission(sb, await loadContent(sb), p) },
  getInviteCandidates: { auth: 'agent', handler: async (sb, p) => getInviteCandidates(sb, await loadContent(sb), p) },
  setReconnectMatchAlert: { auth: 'agent', handler: async (sb, p) => setReconnectMatchAlert(sb, await loadContent(sb), p) },
  // City Bulletin: once the agent is on a team, a Plan ahead post of theirs
  // for that district sends its invites (after the response; see bulletin.ts).
  openReconnectMission: { auth: 'agent', handler: async (sb, p) => {
    const content = await loadContent(sb)
    const r: any = await openReconnectMission(sb, content, p)
    if (r?.success) deliverPlanLater(sb, content, p.agentNo)
    return r
  } },
  inviteReconnectMission: { auth: 'agent', handler: async (sb, p) => inviteReconnectMission(sb, await loadContent(sb), p) },
  removeReconnectParticipant: { auth: 'agent', handler: async (sb, p) => removeReconnectParticipant(sb, await loadContent(sb), p) },
  respondReconnectInvite: { auth: 'agent', handler: async (sb, p) => {
    const content = await loadContent(sb)
    const r: any = await respondReconnectInvite(sb, content, p, prepareStartFor(sb))
    if (r?.success) deliverPlanLater(sb, content, p.agentNo)
    return r
  } },
  // Quest invitations (quest-invites.ts). getQuestInvite is public: the
  // invite page's identity-free live view of the team behind a share link.
  resolveQuestInvite: { auth: 'agent', handler: async (sb, p) => resolveQuestInvite(sb, await loadContent(sb), p) },
  joinQuestByInvite: { auth: 'agent', handler: async (sb, p) => {
    const content = await loadContent(sb)
    const r: any = await joinQuestByInvite(sb, content, p, prepareStartFor(sb))
    if (r?.success) deliverPlanLater(sb, content, p.agentNo)
    return r
  } },
  saveQuestInvite: { auth: 'agent', handler: async (sb, p) => saveQuestInvite(sb, await loadContent(sb), p) },
  listSavedQuestInvites: { auth: 'agent', handler: async (sb, p) => listSavedQuestInvites(sb, await loadContent(sb), p) },
  removeSavedQuestInvite: { auth: 'agent', handler: (sb, p) => removeSavedQuestInvite(sb, p) },
  dismissSavedInviteAlert: { auth: 'agent', handler: (sb, p) => dismissSavedInviteAlert(sb, p) },
  clearQuestInvite: { auth: 'agent', handler: (sb, p) => clearQuestInvite(sb, p) },
  getInviteReasons: { auth: 'agent', handler: async (sb, p) => getInviteReasons(sb, await loadContent(sb), p) },
  sendReconnectMessage: { auth: 'agent', handler: async (sb, p) => sendReconnectMessage(sb, await loadContent(sb), p) },
  leaveRecruitTeam: { auth: 'agent', handler: async (sb, p) => leaveRecruitTeam(sb, await loadContent(sb), p) },
  getTeamBoostStatus: { auth: 'agent', handler: (sb, p) => getTeamBoostStatus(sb, p) },
  pickTeamBoostGoals: { auth: 'agent', handler: (sb, p) => pickTeamBoostGoals(sb, p) },
  submitReconnectMissionCipherAnswer: { auth: 'agent', handler: async (sb, p) => submitReconnectMissionCipherAnswer(sb, p) },
  answerReconnectSharedTrack: { auth: 'agent', handler: async (sb, p) => answerReconnectSharedTrack(sb, p) },
  getMyInvites: { auth: 'agent', handler: async (sb, p) => getMyInvites(sb, await loadContent(sb), String(p.agentNo || '').trim().toUpperCase()) },
  submitSuggestion: { auth: 'agent', handler: async (sb, p) => submitSuggestion(sb, p) },
  // MTV VMAs 2026 voting mission — see lib/vma-voting.ts and migration
  // 20260819091000. Self-reported with a screenshot the backend auto-checks.
  getVmaStatus: { auth: 'agent', handler: async (sb, p) => getVmaStatus(sb, await loadContent(sb), p) },
  logVmaVote: { auth: 'agent', handler: async (sb, p) => logVmaVote(sb, await loadContent(sb), p) },
  // (7) Admin review queue for anything OCR couldn't auto-clear.
  adminCardReports: { auth: 'admin', handler: (sb, p) => adminCardReports(sb, p) },
  adminReferrals: { auth: 'admin', handler: (sb, p) => adminReferrals(sb, p) },
  adminReferralDecide: { auth: 'admin', handler: (sb, p) => adminReferralDecide(sb, p) },
  adminGuides: { auth: 'admin', handler: (sb, p) => adminGuides(sb, p) },
  adminGuideRemove: { auth: 'admin', handler: (sb, p) => adminGuideRemove(sb, p) },
  adminAmbassador: { auth: 'admin', handler: (sb, p) => adminAmbassador(sb, p) },
  adminAmbassadorDecide: { auth: 'admin', handler: (sb, p) => adminAmbassadorDecide(sb, p) },
  adminAmbassadorAccount: { auth: 'admin', handler: (sb, p) => adminAmbassadorAccount(sb, p) },
  adminAmbassadorReviewAll: { auth: 'admin', handler: (sb, p) => adminAmbassadorReviewAll(sb, p) },
  adminModerateCard: { auth: 'admin', handler: (sb, p) => adminModerateCard(sb, p) },
  adminBulletin: { auth: 'admin', handler: async (sb, p) => adminBulletin(sb, await loadContent(sb), p) },
  adminModerateBulletin: { auth: 'admin', handler: (sb, p) => adminModerateBulletin(sb, p) },
  adminListVmaPending: { auth: 'admin', handler: async (sb, p) => adminListVmaPending(sb, await loadContent(sb), p) },
  adminReviewVmaVote: { auth: 'admin', handler: async (sb, p) => adminReviewVmaVote(sb, await loadContent(sb), p) },

  // Voting campaigns (MAMA 2026 first) — lib/vote-campaign.ts and migration
  // 20261013150000. Agent routes act only on the session-verified caller;
  // review routes are admin-key gated like every other admin.html action.
  getVotingStatus: { auth: 'agent', handler: (sb, p) => getVotingStatus(sb, p) },
  submitMnetProof: { auth: 'agent', handler: (sb, p) => submitMnetProof(sb, p) },
  submitXProof: { auth: 'agent', handler: (sb, p) => submitXProof(sb, p) },
  setXHandle: { auth: 'agent', handler: (sb, p) => setXHandle(sb, p) },
  removeXHandle: { auth: 'agent', handler: (sb, p) => removeXHandle(sb, p) },
  requestXReplacement: { auth: 'agent', handler: (sb, p) => requestXReplacement(sb, p) },
  openVotingGift: { auth: 'agent', handler: (sb, p) => openVotingGift(sb, p) },
  // MAMA Battle (HOOLIGANS vs ALIENS). Named apart from RE:CELEBRATE's
  // startTeamChoice/chooseTeam, which keep their own tables and rules.
  startVotingTeamChoice: { auth: 'agent', handler: (sb, p) => startVotingTeamChoice(sb, p) },
  chooseVotingTeam: { auth: 'agent', handler: (sb, p) => chooseVotingTeam(sb, p) },
  claimBattleGift: { auth: 'agent', handler: (sb, p) => claimBattleGift(sb, p) },
  claimBattleWinner: { auth: 'agent', handler: (sb, p) => claimBattleWinner(sb, p) },
  // MAMA Event Hub: Team is the caller's own team only; Chat is one room for
  // both teams (lib/battle-hub-service.js). Moderation is admin-key gated.
  getBattleTeam: { auth: 'agent', handler: (sb, p) => getBattleTeam(sb, p) },
  setBattleInstagram: { auth: 'agent', handler: (sb, p) => setBattleInstagram(sb, p) },
  getBattleChat: { auth: 'agent', handler: (sb, p) => getBattleChat(sb, p) },
  sendBattleChat: { auth: 'agent', handler: (sb, p) => sendBattleChat(sb, p) },
  reactBattleChat: { auth: 'agent', handler: (sb, p) => reactBattleChat(sb, p) },
  reportBattleChat: { auth: 'agent', handler: (sb, p) => reportBattleChat(sb, p) },
  muteBattleChat: { auth: 'agent', handler: (sb, p) => muteBattleChat(sb, p) },
  adminListBattleChat: { auth: 'admin', handler: (sb, p) => adminListBattleChat(sb, p) },
  adminModerateBattleChat: { auth: 'admin', handler: (sb, p) => adminModerateBattleChat(sb, p) },
  // LOVE IS BLIND? — event-only tables (lib/love-is-blind-service.js).
  getLibEvent: { auth: 'agent', handler: (sb, p) => getLibEvent(sb, p) },
  libStartChoice: { auth: 'agent', handler: (sb, p) => libStartChoice(sb, p) },
  libChooseTeam: { auth: 'agent', handler: (sb, p) => libChooseTeam(sb, p) },
  libSetChoeaedol: { auth: 'agent', handler: (sb, p) => libSetChoeaedol(sb, p) },
  libFriendSearch: { auth: 'agent', handler: (sb, p) => libFriendSearch(sb, p) },
  libFriendMark: { auth: 'agent', handler: (sb, p) => libFriendMark(sb, p) },
  getGdaMe: { auth: 'agent', handler: (sb, p) => getGdaMe(sb, p) },
  libSetRefCode: { auth: 'agent', handler: (sb, p) => libSetRefCode(sb, p) },
  libSetPhoto: { auth: 'agent', handler: (sb, p) => libSetPhoto(sb, p) },
  adminLibOverview: { auth: 'admin', handler: (sb) => adminLibOverview(sb) },
  adminLibConfig: { auth: 'admin', handler: (sb, p) => adminLibConfig(sb, p) },
  adminLibInvite: { auth: 'admin', handler: (sb, p) => adminLibInvite(sb, p) },
  getLibChat: { auth: 'agent', handler: (sb, p) => getLibChat(sb, p) },
  sendLibChat: { auth: 'agent', handler: (sb, p) => sendLibChat(sb, p) },
  reactLibChat: { auth: 'agent', handler: (sb, p) => reactLibChat(sb, p) },
  reportLibChat: { auth: 'agent', handler: (sb, p) => reportLibChat(sb, p) },
  libPickWord: { auth: 'agent', handler: (sb, p) => libPickWord(sb, p) },
  libAutoAssign: { auth: 'agent', handler: (sb, p) => libAutoAssign(sb, p) },
  getLibParty: { auth: 'agent', handler: (sb) => getLibParty(sb) },
  getLibRanks: { auth: 'agent', handler: (sb, p) => getLibRanks(sb, p) },
  getLibTeam: { auth: 'agent', handler: (sb, p) => getLibTeam(sb, p) },
  libSetSocials: { auth: 'agent', handler: (sb, p) => libSetSocials(sb, p) },
  getLibTeamHub: { auth: 'agent', handler: (sb, p) => getLibTeamHub(sb, p) },
  getLibInvites: { auth: 'agent', handler: (sb, p) => getLibInvites(sb, p) },
  pingLibPresence: { auth: 'agent', handler: (sb, p) => pingLibPresence(sb, p) },
  getLibThanks: { auth: 'agent', handler: (sb) => getLibThanks(sb) },
  getLibTeamUnread: { auth: 'agent', handler: (sb, p) => getLibTeamUnread(sb, p) },
  addLibPlaylist: { auth: 'agent', handler: (sb, p) => addLibPlaylist(sb, p) },
  removeLibPlaylist: { auth: 'agent', handler: (sb, p) => removeLibPlaylist(sb, p) },
  lookupLibPlaylist: { auth: 'agent', handler: (sb, p) => lookupLibPlaylist(sb, p) },
  getLibTeamChat: { auth: 'agent', handler: (sb, p) => getLibTeamChat(sb, p) },
  sendLibTeamChat: { auth: 'agent', handler: (sb, p) => sendLibTeamChat(sb, p) },
  reactLibTeamChat: { auth: 'agent', handler: (sb, p) => reactLibTeamChat(sb, p) },
  reportLibTeamChat: { auth: 'agent', handler: (sb, p) => reportLibTeamChat(sb, p) },
  adminLibChat: { auth: 'admin', handler: (sb, p) => adminLibChat(sb, p) },
  adminLibModerate: { auth: 'admin', handler: (sb, p) => adminLibModerate(sb, p) },
  adminLibMute: { auth: 'admin', handler: (sb, p) => adminLibMute(sb, p) },
  adminLibRoom: { auth: 'admin', handler: (sb, p) => adminLibRoom(sb, p) },
  adminLibPlaylists: { auth: 'admin', handler: (sb) => adminLibPlaylists(sb) },
  adminLibRemovePlaylist: { auth: 'admin', handler: (sb, p) => adminLibRemovePlaylist(sb, p) },
  adminLibVetoWord: { auth: 'admin', handler: (sb, p) => adminLibVetoWord(sb, p) },
  adminLibStreaming: { auth: 'admin', handler: (sb) => adminLibStreaming(sb) },
  adminLibRunTally: { auth: 'admin', handler: (sb) => adminLibRunTally(sb) },
  // Phase 3: nothing is announced until the owner approves it here.
  adminLibResults: { auth: 'admin', handler: (sb) => adminLibResults(sb) },
  adminLibApprove: { auth: 'admin', handler: (sb, p) => adminLibApprove(sb, p) },
  adminLibWithdraw: { auth: 'admin', handler: (sb, p) => adminLibWithdraw(sb, p) },
  // pg_cron rc-lib-tally (20261126130500): every 5 min during the event window.
  cronLibTally: { auth: 'cron', handler: (sb) => cronLibTally(sb) },
  adminListCampaignProofs: { auth: 'admin', handler: (sb, p) => adminListCampaignProofs(sb, p) },
  adminRecordCampaignChecks: { auth: 'admin', handler: (sb, p) => adminRecordCampaignChecks(sb, p) },
  adminReviewCampaignProof: { auth: 'admin', handler: (sb, p) => adminReviewCampaignProof(sb, p) },
  adminListXReplacements: { auth: 'admin', handler: (sb, p) => adminListXReplacements(sb, p) },
  adminDecideXReplacement: { auth: 'admin', handler: (sb, p) => adminDecideXReplacement(sb, p) },
  // PC Giveaway (giveaway-admin.html, giveaway-wheel.html). Admin key only.
  // The database refuses list edits after the freeze and any second draw.
  adminGiveawayGet: { auth: 'admin', handler: (sb, p) => adminGiveawayGet(sb, p) },
  adminGiveawayPrepare: { auth: 'admin', handler: (sb, p) => adminGiveawayPrepare(sb, p) },
  adminGiveawayFreeze: { auth: 'admin', handler: (sb, p) => adminGiveawayFreeze(sb, p) },
  adminGiveawayWheel: { auth: 'admin', handler: (sb, p) => adminGiveawayWheel(sb, p) },
  adminGiveawayDraw: { auth: 'admin', handler: (sb, p) => adminGiveawayDraw(sb, p) },
  // BTS X Vote Pulse refresh — Supabase Cron, about 4 times a day during
  // voting (migration 20261013150500). Takes no params, like cronStorageSweep.
  cronVotePulse: { auth: 'cron', handler: (sb) => cronVotePulse(sb) },
  // pg_cron rc-mnet-verify-kick: re-sends the auto-verify nudge while a certificate waits.
  cronMnetVerifyKick: { auth: 'cron', handler: () => cronMnetVerifyKick() },

  // ── Backup Pass — see lib/backup-pass.ts and migration 20260819110000 ──
  getBackupStatus: { auth: 'agent', handler: async (sb, p) => getBackupStatus(sb, await loadContent(sb), p) },
  getHelpingZone: { auth: 'agent', handler: async (sb, p) => getHelpingZone(sb, await loadContent(sb), p) },
  guideHomeBaseAgent: { auth: 'agent', handler: async (sb, p) => guideHomeBaseAgent(sb, await loadContent(sb), p) },
  guideHomeBaseList: { auth: 'agent', handler: async (sb, p) => guideHomeBaseList(sb, await loadContent(sb), p) },
  // HT Guide help: offers, requests and the private chat (guide-help.ts)
  guideHelpStart: { auth: 'agent', handler: async (sb, p) => guideHelpStart(sb, await loadContent(sb), p) },
  guideHelpRequest: { auth: 'agent', handler: (sb, p) => guideHelpRequest(sb, p) },
  guideHelpAct: { auth: 'agent', handler: (sb, p) => guideHelpAct(sb, p) },
  guideHelpChat: { auth: 'agent', handler: (sb, p) => guideHelpChat(sb, p) },
  guideHelpSend: { auth: 'agent', handler: (sb, p) => guideHelpSend(sb, p) },
  guideHelpPass: { auth: 'agent', handler: (sb, p) => guideHelpPass(sb, p) },
  guideHelpReport: { auth: 'agent', handler: (sb, p) => guideHelpReport(sb, p) },
  listOpenBackupRequests: { auth: 'agent', handler: async (sb, p) => listOpenBackupRequests(sb, await loadContent(sb), p) },
  openBackupRequest: { auth: 'agent', handler: async (sb, p) => openBackupRequest(sb, await loadContent(sb), p) },
  joinBackupRequest: { auth: 'agent', handler: (sb, p) => joinBackupRequest(sb, p) },
  leaveBackupHelper: { auth: 'agent', handler: (sb, p) => leaveBackupHelper(sb, p) },
  closeMyBackupRequest: { auth: 'agent', handler: async (sb, p) => closeMyBackupRequest(sb, await loadContent(sb), p) },

  // ── Supply Chest — see lib/supply-chest.ts and migration 20260819120000 ─
  getChestStatus: { auth: 'agent', handler: async (sb, p) => getChestStatus(sb, await loadContent(sb), p) },
  openChest: { auth: 'agent', handler: async (sb, p) => openChest(sb, await loadContent(sb), p) },
  // ── Group Supply Chest — see lib/vma-community-chest.ts and migration 20260820140000 ─
  getCommunityChestStatus: { auth: 'agent', handler: async (sb, p) => getCommunityChestStatus(sb, await loadContent(sb), p) },
  openCommunityChest: { auth: 'agent', handler: async (sb, p) => openCommunityChest(sb, await loadContent(sb), p) },
  // Reconnect goal (sotd/cipher/memory puzzle variants).
  submitReconnectPuzzleAnswer: { auth: 'agent', handler: (sb, p) => submitReconnectPuzzleAnswer(sb, null, p) },
  // admin-gated inside the handler via SYNC_ADMIN_KEY
  launchDefuse: { auth: 'public', handler: (sb, p) => adminLaunchDefuse(sb, p) },
  // ARMY Comms — gated inside the handler itself on real Red Zone
  // contribution (rc_defuse_contrib.streams >= 1 for the given eventId),
  // not just agent auth.
  getDefuseMessages: { auth: 'agent', handler: (sb, p) => getDefuseMessages(sb, p) },
  sendDefuseMessage: { auth: 'agent', handler: (sb, p) => sendDefuseMessage(sb, p) },
  getRedZoneDefence: { auth: 'agent', handler: (sb, p) => getRedZoneDefence(sb, p) },
  getRedZoneNotStreamed: { auth: 'agent', handler: (sb, p) => getRedZoneNotStreamed(sb, p) },

  // ── Candy Star Generator — player-facing ───────────────
  getAlpacaOptions: { auth: 'agent', handler: (sb, p) => getAlpacaOptions(sb, p) },
  generateAlpaca: { auth: 'agent', handler: (sb, p) => generateAlpaca(sb, p) },
  previewAlpaca: { auth: 'agent', handler: (sb, p) => previewAlpaca(sb, p) },
  getCandyPlaylistLibrary: { auth: 'agent', handler: (sb, p) => getCandyPlaylistLibrary(sb, p) },
  amIPlaylistMaker: { auth: 'agent', handler: (sb, p) => amIPlaylistMaker(sb, p) },
  getPlaylistMakerHub: { auth: 'agent', handler: (sb, p) => getPlaylistMakerHub(sb, p) },
  setCandyPlaylistSaved: { auth: 'agent', handler: (sb, p) => setCandyPlaylistSaved(sb, p) },
  deleteCandyPlaylist: { auth: 'agent', handler: (sb, p) => deleteCandyPlaylist(sb, p) },
  shareCandyPlaylist: { auth: 'agent', handler: (sb, p) => shareCandyPlaylist(sb, p) },
  reportCandyPlaylist: { auth: 'agent', handler: (sb, p) => reportCandyPlaylist(sb, p) },
  adminDeleteAlpacaPlaylist: { auth: 'admin', handler: (sb, p) => adminDeleteAlpacaPlaylist(sb, p) },

  // ── Candy Star Generator — admin-only (catalog/filler/OAuth/raw generate) ─
  // Gated centrally below via SYNC_ADMIN_KEY, same secret adminLaunchDefuse
  // uses — see candy-star-admin.html, which is the intended caller.
  refreshBTSCatalog: { auth: 'admin', handler: (sb) => refreshBTSCatalog(sb) },
  getBTSCatalog: { auth: 'admin', handler: (sb) => getBTSCatalog(sb) },
  searchBTSTracks: { auth: 'admin', handler: (sb, p) => searchBTSTracks(sb, p as any) },
  resolveMoreCatalog: { auth: 'admin', handler: (sb, p) => resolveMoreCatalog(sb, parseInt(String(p.batchSize)) || 15) },
  addPlaylistToCatalog: { auth: 'admin', handler: (sb, p) => addPlaylistToCatalog(sb, p as any) },
  addCatalogSongManual: { auth: 'admin', handler: (sb, p) => addCatalogSongManual(sb, p as any) },
  patchCatalogSongIsrc: { auth: 'admin', handler: (sb, p) => patchCatalogSongIsrc(sb, p as any) },
  bulkFetchIsrcs: { auth: 'admin', handler: (sb, p) => bulkFetchIsrcs(sb, parseInt(String(p.batchSize)) || 10) },
  addAlbumToCatalog: { auth: 'admin', handler: (sb, p) => addAlbumToCatalog(sb, p as any) },
  getCatalogAlbums: { auth: 'admin', handler: (sb) => getCatalogAlbums(sb) },
  removeCatalogAlbum: { auth: 'admin', handler: (sb, p) => removeCatalogAlbum(sb, p as any) },
  importFillerPlaylist: { auth: 'admin', handler: (sb, p) => importFillerPlaylist(sb, p as any) },
  addFillerManual: { auth: 'admin', handler: (sb, p) => addFillerManual(sb, p as any) },
  getFillerLibrary: { auth: 'admin', handler: (sb) => getFillerLibrary(sb) },
  removeFiller: { auth: 'admin', handler: (sb, p) => removeFiller(sb, p as any) },
  validatePlaylist: { auth: 'admin', handler: (sb, p) => validatePlaylist(sb, p as any) },
  validatePlaylistFromTracks: { auth: 'admin', handler: (sb, p) => validatePlaylistFromTracks(sb, p as any) },
  spotifyAuthUrl: { auth: 'admin', handler: (_sb, p) => spotifyAuthUrl(p as any) },
  spotifyExchangeCode: { auth: 'admin', handler: (sb, p) => spotifyExchangeCode(sb, p as any) },
  getSpotifyConnection: { auth: 'admin', handler: (sb) => getSpotifyConnection(sb) },
  disconnectSpotify: { auth: 'admin', handler: (sb) => disconnectSpotify(sb) },
  generatePlaylist: { auth: 'admin', handler: (sb, p) => generatePlaylist(sb, p) },

  // ── Admin panel (admin.html) — Red Zone status, broadcasts, agent lookup ─
  // Same SYNC_ADMIN_KEY gate as everything else marked 'admin' above.
  // launchDefuse itself stays as it was (public route, manual key check
  // inside adminLaunchDefuse) — this is a read-only companion so the panel
  // can show whether an event is already active before firing a new one.
  adminGetActiveDefuse: { auth: 'admin', handler: (sb) => adminGetActiveDefuse(sb) },
  adminCreateBroadcast: { auth: 'admin', handler: (sb, p) => adminCreateBroadcast(sb, p) },
  adminSetMamaLive: { auth: 'admin', handler: (sb, p) => adminSetMamaLive(sb, p) },
  adminListBroadcasts: { auth: 'admin', handler: (sb) => adminListBroadcasts(sb) },
  adminDeleteBroadcast: { auth: 'admin', handler: (sb, p) => adminDeleteBroadcast(sb, p) },
  adminGetAgent: { auth: 'admin', handler: (sb, p) => adminGetAgent(sb, p) },
  adminListAgents: { auth: 'admin', handler: (sb, p) => adminListAgents(sb, p) },
  adminGetAgentTracks: { auth: 'admin', handler: (sb, p) => adminGetAgentTracks(sb, p) },
  adminScanAltAccounts: { auth: 'admin', handler: (sb, p) => adminScanAltAccounts(sb, p) },
  adminDeleteAgent: { auth: 'admin', handler: (sb, p) => adminDeleteAgent(sb, p) },
  adminDeleteInactiveAgents: { auth: 'admin', handler: (sb, p) => adminDeleteInactiveAgents(sb, p) },
  sendInactiveReminders: { auth: 'admin', handler: (sb, p) => sendInactiveReminders(sb, p) },
  // Same handler, reachable by pg_cron. Terms and the Privacy Policy both
  // say a warning email goes out before an inactive file is deleted; the
  // deletion has run daily since August but the warning has only ever been
  // an admin route somebody had to remember to press, so that sentence was
  // not reliably true. The admin route stays for manual sends.
  cronInactiveReminders: { auth: 'cron', handler: (sb, p) => sendInactiveReminders(sb, p) },
  adminResetAgentXp: { auth: 'admin', handler: (sb, p) => adminResetAgentXp(sb, p) },
  adminSyncAllStreams: { auth: 'admin', handler: (sb, p) => adminSyncAllStreams(sb, p) },
  // The same sync from pg_cron, one slice of agents per call (migration
  // 20261110150500). GitHub's hourly schedule fired every 4-8 hours and a
  // whole-fleet call often ran out of worker resources.
  cronSyncAllStreams: { auth: 'cron', handler: (sb, p) => adminSyncAllStreams(sb, p) },
  // Called by Supabase Cron with a dedicated token generated in database
  // Vault by the scheduler migration.
  // This captures provider rows only; hourly adminSyncAllStreams still owns
  // game rollups and XP conversion.
  adminCaptureStreamSources: { auth: 'cron', handler: (sb, p) => adminCaptureStreamSources(sb, p) },
  // Drains rc_storage_deletion_queue: queue anything newly due, delete the
  // files from Storage under a lease, then clear the vote rows that pointed at
  // them. Until now sweepStorageDeletions was only reachable through
  // adminSyncAllStreams, and nothing has called THAT on a schedule since the
  // fleet sync stopped running hourly -- so proof files were queued (03:40
  // daily) and then never deleted. The 30-day deletion promise rested on
  // somebody pressing an admin button.
  //
  // Deliberately takes no params: the defaults are the retention policy, and
  // forwarding `reason` would let anything holding the cron token drain the
  // 'qa' rehearsal rows that rc_next_storage_deletions exists to keep separate.
  cronStorageSweep: { auth: 'cron', handler: (sb) => sweepStorageDeletions(sb) },
  // RUN AMI: settle matches nobody is polling and close idle rooms (pg_cron
  // every minute, migration 20261018120500).
  cronRunAmiSweep: { auth: 'cron', handler: (sb) => cronRunAmiSweep(sb) },
  // Rap Line to 1B: refresh the informational Spotify totals (pg_cron daily,
  // fetches every 3 days; migration 20261027200500). Takes no params.
  cronRaplineRefresh: { auth: 'cron', handler: (sb) => cronRaplineRefresh(sb) },
  cronMamaRankCheck: { auth: 'cron', handler: (sb) => cronMamaRankCheck(sb) },
  // Weekly Collection XP for the week that just ended, for everyone eligible
  // (pg_cron rc-collection-settle, migration 20261124120000). Only the week
  // that just ended, within its catch-up window; forwards nothing else.
  cronSettleCollectionXp: { auth: 'cron', handler: (sb) => settleCollectionXp(sb, {}) },
  // The same plan, never paid: who would get what for a week (admin check).
  adminPreviewCollectionSettle: { auth: 'admin', handler: (sb, p) => settleCollectionXp(sb, { weekKey: p.weekKey, dryRun: true }) },
  adminGetEngagementReport: { auth: 'admin', handler: (sb, p) => adminGetEngagementReport(sb, p) },

  // Batch-assign a series of connect/invite missions for one reconnect goal
  // at once — the rest of that system's admin config now lives on the goal
  // itself (adminAddGoal/adminUpdateGoal below), not a separate panel.
  adminAutoAssignMissions: { auth: 'admin', handler: (sb, p) => adminAutoAssignMissions(sb, p) },
  // Reconnect tab: who's stuck alone waiting for a partner, and a way to
  // pair two of them by hand instead of adminAutoAssignMissions's shuffle.
  adminListStuckReconnects: { auth: 'admin', handler: async (sb) => adminListStuckReconnects(sb, await loadContent(sb)) },
  adminPairReconnect: { auth: 'admin', handler: (sb, p) => adminPairReconnect(sb, p) },
  // Read-only dashboard views (lib/admin-readonly.ts): SELECT only.
  adminListLeaves: { auth: 'admin', handler: (sb, p) => adminListLeaves(sb, p) },
  adminCleanupPreview: { auth: 'admin', handler: (sb, p) => adminCleanupPreview(sb, p) },
  adminAttention: { auth: 'admin', handler: async (sb, p) => adminAttention(sb, await loadContent(sb), p) },
  adminHelpTickets: { auth: 'admin', handler: (sb, p) => adminHelpTickets(sb, p) },
  adminListReconnectQuests: { auth: 'admin', handler: async (sb, p) => adminListReconnectQuests(sb, await loadContent(sb), p) },
  adminGetReconnectQuest: { auth: 'admin', handler: async (sb, p) => adminGetReconnectQuest(sb, await loadContent(sb), p) },

  // ── Admin panel (admin.html) — Goals ── rc_goals is per-district (track,
  // album, and reconnect kinds) — see goals.ts's module comment and
  // districts.ts's freezeGoals().
  adminListGoals: { auth: 'admin', handler: (sb) => adminListGoals(sb) },
  adminAddGoal: { auth: 'admin', handler: (sb, p) => adminAddGoal(sb, p) },
  adminUpdateGoal: { auth: 'admin', handler: (sb, p) => adminUpdateGoal(sb, p) },
  adminDeleteGoal: { auth: 'admin', handler: (sb, p) => adminDeleteGoal(sb, p) },
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    // Scrobblers don't speak this API's {action: ...} JSON shape — they're
    // detected by request shape, same multiplexing arirang-btsbackend uses,
    // and handed off before the body is touched (or with it parsed once,
    // below) so the normal action dispatch never sees them.
    const reqUrl = new URL(req.url)
    const shareImageMatch = reqUrl.pathname.match(/\/share-image\/([A-Za-z0-9_-]{22})\.png$/)
    if (req.method === 'GET' && shareImageMatch) return shareImageResponse(supabase, shareImageMatch[1])
    const authHeader = req.headers.get('Authorization') || ''
    if (/^token\s+/i.test(authHeader)) {
      return handleListenBrainzLike(supabase, req, reqUrl.pathname)
    }

    let params: Record<string, unknown> = {}
    if (req.method === 'POST') {
      const text = await req.text()
      params = text ? JSON.parse(text) : {}
    } else {
      params = Object.fromEntries(reqUrl.searchParams)
    }

    if (params.eventName) {
      return handleWebScrobblerWebhook(supabase, params, reqUrl.searchParams.get('pin') || '')
    }

    const action = String(params.action || '')
    const route = ROUTES[action]
    if (!route) return jsonResponse({ success: false, error: `Action "${action}" not found` }, 404)

    if (route.auth === 'agent' || route.auth === 'badge') {
      if (!params.agentNo) return jsonResponse({ success: false, error: 'Agent number required' }, 401)
      const session = await checkSessionState(supabase, String(params.agentNo), params.sessionToken)
      // A database blip says nothing about the token: answer "try again"
      // (the game retries quietly) rather than signing the player out.
      if (session === 'unavailable') return jsonResponse({ success: false, error: 'session_check_unavailable', retryable: true }, 503)
      if (session !== 'ok') return jsonResponse({ success: false, error: 'invalid_session' }, 401)
    }

    // Checked only AFTER the session is proven, so this can never be used to
    // probe who is or isn't a badge editor without a valid login.
    if (route.auth === 'badge' && !(await isBadgeEditor(supabase, String(params.agentNo)))) {
      return jsonResponse({ success: false, error: 'not_badge_editor' }, 403)
    }

    if (route.auth === 'admin' && !isAdminAuthorized(params)) {
      return jsonResponse({ success: false, error: 'Unauthorized' }, 401)
    }

    if (route.auth === 'cron') {
      const { data: validCron } = await supabase.rpc('rc_validate_stream_sync_token', {
        p_token: String(params.cronToken || ''),
      })
      if (!validCron) return jsonResponse({ success: false, error: 'Unauthorized' }, 401)
    }

    const result = await route.handler(supabase, params)
    // A player action may have changed what the game state shows: drop the
    // agent's 30 s copy (never for reads or event chat).
    if ((route.auth === 'agent' || route.auth === 'badge') && changesState(action)) {
      await gameStateGuard(supabase).invalidate(String(params.agentNo))
    }
    // Usernames are for signed-in agents only. Every public action's reply is
    // stripped of them here as well, whatever the handler did.
    return jsonResponse(route.auth === 'public' ? stripSocial(result) : result, 200)
  } catch (error) {
    console.error('op-reconnect error:', (error as Error).message)
    return jsonResponse({ success: false, error: (error as Error).message }, 200)
  }
})
