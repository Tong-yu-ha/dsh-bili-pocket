const JUNK = /^(?:哈+|6+|顶+|第一|前排|来了|打卡|好耶|太棒了|支持|赞+|牛+|沙发|马克|mark|围观|路过|水)+$/i
const AD = /(?:加群|私信我|微信|vx|v信|qq群|代刷|互粉|互关|优惠券)/i

export function worthDiscussion(text) {
  const value = String(text || '').trim()
  if (!value || AD.test(value)) return false
  const core = value.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').trim()
  if (!core || JUNK.test(core.replace(/\s/g, ''))) return false
  if (/[?？]/.test(core)) return core.length >= 3
  const han = (core.match(/[\u4e00-\u9fa5]/g) || []).length
  return han >= 6 || core.length >= 10 || /(?:怎么|如何|为什么|请问|有没有|哪个|观点|觉得)/.test(core)
}

export function discussionCandidates(comments, selfUid) {
  const seen = new Set()
  return comments.filter(comment => {
    if (!comment?.rpid || seen.has(comment.rpid)) return false
    seen.add(comment.rpid)
    if (selfUid && String(comment.mid) === String(selfUid)) return false
    return worthDiscussion(comment.message)
  })
}
