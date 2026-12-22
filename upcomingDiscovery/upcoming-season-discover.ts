/// <reference path="./plugin.d.ts" />
/// <reference path="./system.d.ts" />
/// <reference path="./app.d.ts" />
/// <reference path="./core.d.ts" />

/**
 * Upcoming Season & Newly Added (Discover & Home)
 */
function init() {
    $ui.register((ctx) => {
        // ------------------------------------------------------------------
        // CONFIG & USER SETTINGS
        // ------------------------------------------------------------------

        const ANCHOR_SELECTORS = ["main", "body"]
        const CARD_W = 250
        const GAP = 16
        const DEFAULT_AUTOPLAY_SEC = 5
        const PER_PAGE = 50
        const MAX_PAGES = 3
        const FAIL_COOLDOWN_MS = 5 * 60 * 1000
        const AFTER_HEADING = "Best of Last Season"
        const HEADING_SEL = "h1,h2,h3,h4,h5,h6"
        const DEBUG = true

        const ALL_FORMATS = ["MOVIE", "TV", "ONA", "TV_SHORT", "OVA", "SPECIAL", "MUSIC"]
        const FORMAT_ORDER: { [k: string]: number } = {
            MOVIE: 1,
            TV: 2,
            ONA: 3,
            TV_SHORT: 4,
            OVA: 5,
            SPECIAL: 6,
            MUSIC: 7,
        }

        function getCfg(key: string, fallback: string): string {
            try {
                // Seanime's API for values set in the extension's settings (manifest "userConfig").
                const v: any = typeof $getUserPreference === "function" ? $getUserPreference(key) : null
                if (v !== null && v !== undefined && String(v).trim() !== "") {
                    return String(v).trim()
                }
            } catch (e) {
                // fall through to the default
            }
            return fallback
        }

        function getBoolCfg(key: string, fallback: boolean): boolean {
            const v = getCfg(key, fallback ? "true" : "false").toLowerCase()
            return v === "true" || v === "1" || v === "yes"
        }

        function getSettings() {
            const rawFormats = getCfg("formats", "MOVIE, TV, ONA, OVA, SPECIAL")
            const parsedFormats = rawFormats
                .split(",")
                .map((s) => s.trim().toUpperCase())
                .filter((s) => ALL_FORMATS.indexOf(s) !== -1)

            const maxItemsRaw = parseInt(getCfg("max-items", "100"), 10)
            const maxItems = isNaN(maxItemsRaw) ? 100 : Math.max(10, Math.min(150, maxItemsRaw))

            const behaviorRaw = getCfg("in-list-behavior", "normal").toLowerCase()
            const inListBehavior: "normal" | "last" | "hide" =
                behaviorRaw === "hide" ? "hide" : (behaviorRaw === "last" ? "last" : "normal")

            // Seconds between slides; 0 = no auto-sliding. Seanime does not expose its own value.
            const parseSec = (key: string): number => {
                const n = parseFloat(getCfg(key, String(DEFAULT_AUTOPLAY_SEC)))
                if (isNaN(n)) return DEFAULT_AUTOPLAY_SEC
                if (n <= 0) return 0
                return Math.max(1, Math.min(60, n))
            }

            return {
                autoplayDiscoverSec: parseSec("autoplay-discover"),
                autoplayHomeSec: parseSec("autoplay-home"),
                formats: parsedFormats.length > 0 ? parsedFormats : ["MOVIE", "TV", "ONA", "OVA", "SPECIAL"],
                maxItems,
                inListBehavior,
                upcomingOnDiscover: getBoolCfg("upcoming-discover", true),
                upcomingOnHome: getBoolCfg("upcoming-home", false),
                newlyAddedOnDiscover: getBoolCfg("newly-added-discover", false),
                newlyAddedOnHome: getBoolCfg("newly-added-home", false),
            }
        }

        function log(msg: string) {
            if (DEBUG) console.log("[upcoming-season] " + msg)
        }

        // ------------------------------------------------------------------
        // SEASON LOGIC
        // ------------------------------------------------------------------

        function getNextSeason(now: Date) {
            const m = now.getMonth() // 0-11
            const y = now.getFullYear()
            if (m <= 2) return { season: "SPRING", year: y }
            if (m <= 5) return { season: "SUMMER", year: y }
            if (m <= 8) return { season: "FALL", year: y }
            return { season: "WINTER", year: y + 1 }
        }

        function seasonLabel(season: string) {
            return season.charAt(0) + season.slice(1).toLowerCase()
        }

        // ------------------------------------------------------------------
        // DATA FETCHING (with pagination)
        // ------------------------------------------------------------------

        const UPCOMING_QUERY =
            "query($season:MediaSeason,$year:Int,$page:Int,$perPage:Int,$formats:[MediaFormat]){" +
            "Page(page:$page,perPage:$perPage){" +
            "pageInfo{hasNextPage}" +
            "media(season:$season,seasonYear:$year,type:ANIME,isAdult:false," +
            "format_in:$formats,sort:POPULARITY_DESC){" +
            "id format episodes averageScore popularity bannerImage season seasonYear " +
            "startDate{year month day} " +
            "title{romaji english userPreferred} coverImage{large extraLarge}" +
            "}}}"

        const NEWLY_ADDED_QUERY =
            "query($page:Int,$perPage:Int,$formats:[MediaFormat]){" +
            "Page(page:$page,perPage:$perPage){" +
            "pageInfo{hasNextPage}" +
            "media(type:ANIME,isAdult:false,format_in:$formats,sort:ID_DESC){" +
            "id format episodes averageScore popularity bannerImage season seasonYear " +
            "startDate{year month day} " +
            "title{romaji english userPreferred} coverImage{large extraLarge}" +
            "}}}"

        let upcomingCache: any[] = []
        let upcomingCacheKey = ""
        let upcomingLabel = ""
        let upcomingFailAt = 0

        let newlyCache: any[] = []
        let newlyCacheKey = ""
        let newlyFailAt = 0

        async function fetchAniList(query: string, variables: any) {
            const res: any = await ctx.fetch("https://graphql.anilist.co", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                body: JSON.stringify({ query, variables }),
            })
            return await res.json()
        }

        async function loadUpcomingItems(settings: ReturnType<typeof getSettings>) {
            const next = getNextSeason(new Date())
            const key = next.season + next.year + "|" + settings.formats.join(",") + "|" + settings.maxItems

            if (upcomingCache.length > 0 && upcomingCacheKey === key) return
            if (upcomingFailAt > 0 && Date.now() - upcomingFailAt < FAIL_COOLDOWN_MS) return

            try {
                let all: any[] = []
                for (let page = 1; page <= MAX_PAGES && all.length < settings.maxItems; page++) {
                    const json: any = await fetchAniList(UPCOMING_QUERY, {
                        season: next.season,
                        year: next.year,
                        page,
                        perPage: PER_PAGE,
                        formats: settings.formats,
                    })
                    const p = json && json.data && json.data.Page ? json.data.Page : null
                    const media: any[] = p && p.media ? p.media : []
                    if (media.length === 0) break
                    all = all.concat(media)
                    if (!p.pageInfo || !p.pageInfo.hasNextPage) break
                }

                if (all.length === 0) {
                    upcomingFailAt = Date.now()
                    log("upcoming: empty response")
                    return
                }

                all.sort((a: any, b: any) => {
                    const fa = FORMAT_ORDER[a.format] || 99
                    const fb = FORMAT_ORDER[b.format] || 99
                    if (fa !== fb) return fa - fb
                    return (b.popularity || 0) - (a.popularity || 0)
                })

                upcomingCache = all.slice(0, settings.maxItems)
                upcomingCacheKey = key
                upcomingLabel = seasonLabel(next.season) + " " + next.year
                upcomingFailAt = 0
                log("loaded " + upcomingCache.length + " upcoming items for " + upcomingLabel)
            } catch (e) {
                upcomingFailAt = Date.now()
                console.error("[upcoming-season] upcoming request failed: " + e)
            }
        }

        async function loadNewlyAddedItems(settings: ReturnType<typeof getSettings>) {
            const key = settings.formats.join(",") + "|" + settings.maxItems

            if (newlyCache.length > 0 && newlyCacheKey === key) return
            if (newlyFailAt > 0 && Date.now() - newlyFailAt < FAIL_COOLDOWN_MS) return

            try {
                let all: any[] = []
                for (let page = 1; page <= MAX_PAGES && all.length < settings.maxItems; page++) {
                    const json: any = await fetchAniList(NEWLY_ADDED_QUERY, {
                        page,
                        perPage: PER_PAGE,
                        formats: settings.formats,
                    })
                    const p = json && json.data && json.data.Page ? json.data.Page : null
                    const media: any[] = p && p.media ? p.media : []
                    if (media.length === 0) break
                    all = all.concat(media)
                    if (!p.pageInfo || !p.pageInfo.hasNextPage) break
                }

                if (all.length === 0) {
                    newlyFailAt = Date.now()
                    log("newly-added: empty response")
                    return
                }

                newlyCache = all.slice(0, settings.maxItems)
                newlyCacheKey = key
                newlyFailAt = 0
                log("loaded " + newlyCache.length + " newly added items")
            } catch (e) {
                newlyFailAt = Date.now()
                console.error("[upcoming-season] newly added request failed: " + e)
            }
        }

        // ------------------------------------------------------------------
        // ICONS & CSS
        // ------------------------------------------------------------------

        function svgUrl(svg: string): string {
            return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")'
        }
        const SVG_HEAD = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' "
        function strokeIcon(body: string, color: string, width: number): string {
            return svgUrl(
                SVG_HEAD + "fill='none' stroke='" + color + "' stroke-width='" + width +
                    "' stroke-linecap='round' stroke-linejoin='round'>" + body + "</svg>",
            )
        }
        const ICON_CAL = strokeIcon(
            "<rect x='3' y='4' width='18' height='18' rx='2'/><path d='M16 2v4M8 2v4M3 10h18'/>",
            "#9a9a9a", 2,
        )
        const HEART_PATH =
            "<path d='M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z'/>"
        const ICON_HEART_GREEN = strokeIcon(HEART_PATH, "#4fbf86", 2.2)
        const ICON_HEART_LAV = strokeIcon(HEART_PATH, "#a5a8ff", 2.2)
        const ICON_PLUS = strokeIcon("<path d='M5 12h14M12 5v14'/>", "#d4d4d4", 2)
        const ICON_TRASH = strokeIcon(
            "<path d='M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6'/>",
            "#f0787a", 2,
        )
        const ICON_PLAY = svgUrl(SVG_HEAD + "fill='%23e5e5e5'><path d='M7 4l13 8-13 8z'/></svg>".replace("%23", "#"))

        const CSS =
            ".usc-wrap{position:relative;overflow:hidden;width:100%}" +
            ".usc-track{display:flex;align-items:flex-start;gap:" + GAP + "px;" +
            "transition:transform .7s cubic-bezier(.4,0,.2,1);will-change:transform}" +
            ".usc{position:relative;flex:0 0 " + CARD_W + "px;width:" + CARD_W + "px;height:410px;cursor:pointer}" +
            ".usc-pop{position:absolute;top:-5%;left:-1.5%;width:103%;height:105%;display:flex;flex-direction:column;" +
            "padding:8px;box-sizing:border-box;background:var(--media-card-popup-background,#0a0a0a);" +
            "border:1px solid rgba(255,255,255,0.05);border-radius:0.7rem;opacity:0;visibility:hidden;" +
            "transition:opacity .15s ease-in-out;z-index:15;transform:translateZ(0);" +
            "will-change:opacity,transform;contain:layout paint style}" +
            ".usc:hover .usc-pop{opacity:1;visibility:visible}" +
            ".usc-ban{position:relative;aspect-ratio:4/2;border-radius:8px;overflow:hidden;background:#161616;" +
            "flex:0 0 auto;margin-bottom:8px;isolation:isolate}" +
            ".usc-ban img{width:100%;height:100%;object-fit:cover;object-position:center;display:block}" +
            ".usc-ban:after{content:'';position:absolute;left:0;right:0;bottom:-4px;height:80%;" +
            "background:linear-gradient(to top,var(--media-card-popup-background,#0a0a0a) 10%,transparent);z-index:2}" +
            ".usc-prog{position:absolute;left:6px;bottom:4px;display:flex;align-items:baseline;font-size:17px;" +
            "font-weight:700;z-index:4}" +
            ".usc-p0{color:#f2f2f2}.usc-p1{color:#8a8a8a}" +
            ".usc-t{margin-top:0;text-align:center;font-size:16px;font-weight:600;line-height:20px;color:#dcdcdc;" +
            "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}" +
            ".usc-s{margin-top:3px;text-align:center;font-size:12.5px;line-height:17px;color:#777;white-space:nowrap;" +
            "overflow:hidden;text-overflow:ellipsis}" +
            ".usc-d{margin-top:8px;display:flex;align-items:center;justify-content:center;gap:8px;" +
            "font-size:15px;font-weight:500;line-height:20px;color:#9a9a9a}" +
            ".usc-d:before{content:'';width:15px;height:15px;background:" + ICON_CAL + " center/contain no-repeat}" +
            ".usc-w{margin-top:11px;height:30px;border-radius:8px;background:#1c1c1c;color:#e5e5e5;display:flex;" +
            "align-items:center;justify-content:center;gap:9px;font-weight:600;font-size:13.5px;flex:0 0 auto}" +
            ".usc-w:before{content:'';width:12px;height:12px;background:" + ICON_PLAY + " center/contain no-repeat}" +
            ".usc-w:hover{background:#292929}" +
            ".usc-b{margin-top:auto;display:flex;align-items:center;gap:8px;padding:0 2px 2px 2px}" +
            ".usc-add{width:34px;height:34px;border-radius:50%;background:#171717 " + ICON_PLUS + " center/16px no-repeat;" +
            "color:#d4d4d4;display:flex;align-items:center;justify-content:center;font-size:16px;cursor:pointer}" +
            ".usc-add:hover{background-color:#262626}" +
            ".usc-add.del{background-color:#262626;background-image:" + ICON_TRASH + "}" +
            ".usc-st{margin-top:10px;text-align:center;font-size:13px;line-height:17px;color:#777}" +
            ".usc-st:empty{display:none}" +
            ".usc-dt{margin-top:6px;text-align:center;font-size:13px;line-height:17px;color:#777}" +
            ".usc-st:empty + .usc-dt{margin-top:10px}" +
            ".usc-sc{height:27px;padding:0 13px;border-radius:14px;border:1px solid #222;background:#0f0f0f;" +
            "color:#4fbf86;font-weight:700;font-size:15px;display:flex;align-items:center;gap:6px}" +
            ".usc-sc:before{content:'';width:13px;height:13px;background:" + ICON_HEART_GREEN + " center/contain no-repeat}" +
            ".usc-sc.hi{color:#a5a8ff}" +
            ".usc-sc.hi:before{background-image:" + ICON_HEART_LAV + "}" +
            ".usc-nav{position:absolute;top:150px;width:40px;height:40px;border-radius:50%;background:rgba(10,10,10,.75);" +
            "border:1px solid #2a2a2a;color:#ddd;display:flex;align-items:center;justify-content:center;" +
            "font-size:24px;line-height:1;cursor:pointer;opacity:0;transition:opacity .15s;z-index:20}" +
            ".usc-wrap:hover .usc-nav{opacity:1}" +
            ".usc-prev{left:8px}.usc-next{right:8px}"

        // ------------------------------------------------------------------
        // HELPERS & STATE
        // ------------------------------------------------------------------

        const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        const STATUS_LABELS: { [k: string]: string } = {
            CURRENT: "Currently watching",
            PLANNING: "Planning",
            COMPLETED: "Completed",
            PAUSED: "Paused",
            DROPPED: "Dropped",
            REPEATING: "Rewatching",
        }

        function pickTitle(m: any): string {
            const t = m.title || {}
            return t.userPreferred || t.english || t.romaji || "Unknown"
        }

        function formatText(f: string): string {
            return f === "TV_SHORT" ? "TV SHORT" : f || ""
        }

        function startText(m: any): string {
            const d = m.startDate || {}
            if (!d.year) return "Not yet released"
            let t = ""
            if (d.month) t += MONTHS[d.month - 1] + " "
            if (d.day) t += d.day + ", "
            return "Starts " + t + d.year
        }

        function mediaSeasonLabel(m: any, fallback: string): string {
            if (m.season && m.seasonYear) return seasonLabel(m.season) + " " + m.seasonYear
            if (m.startDate && m.startDate.year) return String(m.startDate.year)
            return fallback
        }

        function statusLabel(st: string): string {
            return STATUS_LABELS[st] || st || ""
        }

        function applyListBehavior(items: any[], behavior: "normal" | "last" | "hide"): any[] {
            if (behavior === "hide") return items.filter((m) => !entryMap[m.id])
            if (behavior === "last") {
                return items.filter((m) => !entryMap[m.id]).concat(items.filter((m) => !!entryMap[m.id]))
            }
            return items
        }

        function mk(tag: string, cls: string, text?: string): Promise<any> {
            return ctx.dom.createElement(tag).then((el: any) => {
                if (cls) el.setAttribute("class", cls)
                if (text) el.setText(text)
                return el
            })
        }

        let currentPath = ""
        let injecting = false
        let entryMap: { [id: number]: any } = {}
        let cardRefs: { [id: number]: any[] } = {}

        interface RowState {
            sectionEl: any
            wrapEl: any
            trackEl: any
            curOffset: number
            paused: boolean
            sliding: boolean
            count: number
            intervalMs: number
            lastAt: number
        }
        let activeRows: { [key: string]: RowState } = {}
        let lastEndSection: any = null

        function removeAllRows() {
            const keys = Object.keys(activeRows)
            for (let i = 0; i < keys.length; i++) {
                const r = activeRows[keys[i]]
                if (r && r.sectionEl) {
                    try { r.sectionEl.remove() } catch (e) {}
                }
            }
            activeRows = {}
            cardRefs = {}
            lastEndSection = null
        }

        function readCollection(bypass: boolean): { [id: number]: any } {
            const map: { [id: number]: any } = {}
            try {
                const col: any = $anilist.getAnimeCollection(bypass)
                const lists: any[] = col && col.MediaListCollection && col.MediaListCollection.lists
                    ? col.MediaListCollection.lists : []
                for (let i = 0; i < lists.length; i++) {
                    const entries: any[] = lists[i] && lists[i].entries ? lists[i].entries : []
                    for (let j = 0; j < entries.length; j++) {
                        const e = entries[j]
                        if (e && e.media && e.media.id) map[e.media.id] = e
                    }
                }
            } catch (e) {
                console.error("[upcoming-season] reading collection failed: " + e)
            }
            return map
        }

        function refreshCard(id: number) {
            const refs = cardRefs[id]
            if (!refs || refs.length === 0) return
            const e = entryMap[id]
            for (let i = 0; i < refs.length; i++) {
                const ref = refs[i]
                if (e) {
                    ref.add.setAttribute("class", "usc-add del")
                    ref.add.setAttribute("title", "Delete from list")
                    ref.st.setText(statusLabel(e.status))
                    ref.dt.setText(startText(ref.m))
                    ref.p0.setText(String(e.progress || 0))
                } else {
                    ref.add.setAttribute("class", "usc-add")
                    ref.add.setAttribute("title", "Add to list")
                    ref.st.setText("")
                    ref.dt.setText(startText(ref.m))
                    ref.p0.setText("0")
                }
            }
        }

        // ---- list actions ----
        function onAddClick(m: any) {
            const id = m.id
            if (entryMap[id]) {
                deleteFromList(m)
                return
            }
            try {
                $anilist.addMediaToCollection([id])
                $anilist.refreshAnimeCollection()
                entryMap = readCollection(false)
                refreshCard(id)
                ctx.toast.info("Added to Planning: " + pickTitle(m))
            } catch (e) {
                console.error("[upcoming-season] add failed id=" + id, e)
                ctx.toast.error("Could not add to your list")
            }
        }

        function deleteFromList(m: any) {
            const id = m.id
            try {
                $anilist.refreshAnimeCollection()
                const fresh = readCollection(true)
                const e: any = fresh[id]
                if (e && Number(e.id) > 0) {
                    ;($anilist as any).deleteEntry(Number(id), Number(e.id))
                    $anilist.refreshAnimeCollection()
                    entryMap = readCollection(false)
                } else {
                    entryMap = fresh
                }
                delete entryMap[id]
                refreshCard(id)
                ctx.toast.info("Removed from your list: " + pickTitle(m))
            } catch (err) {
                console.error("[upcoming-season] delete failed id=" + id, err)
                ctx.toast.error("Could not remove from list")
            }
        }

        // ------------------------------------------------------------------
        // CARD & ROW BUILDERS
        // ------------------------------------------------------------------

        async function buildCard(m: any, fallbackLabel: string) {
            const id = m.id
            const main = pickTitle(m)
            const t = m.title || {}
            const sub = t.english && t.english !== main ? t.english : (t.romaji && t.romaji !== main ? t.romaji : "")
            const cover = m.coverImage ? (m.coverImage.extraLarge || m.coverImage.large || "") : ""
            const banner = m.bannerImage || cover
            const open = () => ctx.screen.navigateTo("/entry", { id: String(id) })
            const score = m.averageScore ? m.averageScore / 10 : 0
            const entry = entryMap[id]
            const sLabel = mediaSeasonLabel(m, fallbackLabel)

            const els = await Promise.all([
                mk("div", "usc"),
                mk("img", ""),
                mk("div", "", main),
                mk("div", "", sLabel),
                mk("div", "usc-pop"),
                mk("div", "usc-ban"),
                mk("img", ""),
                mk("div", "usc-prog"),
                mk("div", "usc-t", main),
                mk("div", "usc-s", sub),
                mk("div", "usc-d", sLabel + " - " + formatText(m.format)),
                mk("div", "usc-w", "Watch"),
                mk("div", "usc-b"),
                mk("div", entry ? "usc-add del" : "usc-add"),
                mk("div", score >= 8.5 ? "usc-sc hi" : "usc-sc", score ? score.toFixed(1) : ""),
                mk("span", "usc-p0", String(entry ? (entry.progress || 0) : 0)),
                mk("span", "usc-p1", "/" + (m.episodes || "?")),
                mk("div", "usc-st", entry ? statusLabel(entry.status) : ""),
                mk("div", "usc-dt", startText(m)),
            ])
            const card = els[0], poster = els[1], pTitle = els[2], pSub = els[3], pop = els[4]
            const ban = els[5], banImg = els[6], prog = els[7], title = els[8], psub = els[9]
            const date = els[10], watch = els[11], bottom = els[12]
            const add = els[13], scoreEl = els[14], p0 = els[15], p1 = els[16], st = els[17], dt = els[18]

            poster.setAttribute("src", cover)
            poster.setAttribute("alt", main)
            poster.setAttribute("loading", "lazy")
            poster.setAttribute(
                "style",
                "width:" + CARD_W + "px;height:333px;object-fit:cover;border-radius:8px;display:block;background:#1a1a1a;",
            )
            pTitle.setAttribute(
                "style",
                "margin-top:10px;font-size:15px;font-weight:600;line-height:1.3;color:#e5e5e5;" +
                    "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;",
            )
            pSub.setAttribute("style", "margin-top:4px;font-size:14px;color:#8a8a8a;")

            banImg.setAttribute("src", banner)
            banImg.setAttribute("alt", main)
            prog.append(p0)
            prog.append(p1)
            ban.append(banImg)
            ban.append(prog)

            pop.append(ban)
            pop.append(title)
            if (sub) pop.append(psub)
            pop.append(date)
            pop.append(watch)
            pop.append(st)
            pop.append(dt)
            add.setAttribute("title", entry ? "Delete from list" : "Add to list")
            bottom.append(add)
            if (score) bottom.append(scoreEl)
            pop.append(bottom)

            card.append(poster)
            card.append(pTitle)
            card.append(pSub)
            card.append(pop)

            poster.addEventListener("click", open)
            pTitle.addEventListener("click", open)
            ban.addEventListener("click", open)
            title.addEventListener("click", open)
            watch.addEventListener("click", open)

            if (!cardRefs[id]) cardRefs[id] = []
            cardRefs[id].push({ add, st, dt, p0, m })
            add.addEventListener("click", () => onAddClick(m))

            return card
        }

        async function slideRow(rowKey: string, dir: number) {
            const r = activeRows[rowKey]
            if (!r || !r.wrapEl || !r.trackEl || r.sliding) return
            r.sliding = true
            try {
                const w = parseFloat(String(await r.wrapEl.getComputedStyle("width"))) || 0
                const total = r.count * (CARD_W + GAP) - GAP
                const maxOff = Math.max(0, total - w)
                let next = r.curOffset + dir * (CARD_W + GAP)
                if (dir > 0 && r.curOffset >= maxOff - 1) next = 0
                else if (dir < 0 && r.curOffset <= 0) next = maxOff
                next = Math.max(0, Math.min(maxOff, next))
                r.curOffset = next
                r.lastAt = Date.now()
                r.trackEl.setStyle("transform", "translateX(" + -next + "px)")
            } catch (e) {
                // ignore
            } finally {
                r.sliding = false
            }
        }

        // Ticks every second; each row slides when its own interval has passed.
        ctx.setInterval(() => {
            if (currentPath !== "/discover" && currentPath !== "/") return
            const now = Date.now()
            const keys = Object.keys(activeRows)
            for (let i = 0; i < keys.length; i++) {
                const k = keys[i]
                const r = activeRows[k]
                if (!r || r.paused || r.intervalMs <= 0) continue
                if (now - r.lastAt >= r.intervalMs) slideRow(k, 1)
            }
        }, 1000)

        async function buildAndInsertRow(
            rowKey: string,
            headingText: string,
            items: any[],
            fallbackLabel: string,
            insertAfterHeading: string | null,
            includeStyle: boolean,
            atEnd: boolean,
            intervalMs: number,
        ) {
            if (items.length === 0) return

            const attr = "data-usc-row"
            const section = await ctx.dom.createElement("div")
            section.setAttribute(attr, rowKey)
            section.setAttribute("style", "padding:24px 0 8px 0;")

            const heading = await ctx.dom.createElement("h2")
            heading.setText(headingText)
            heading.setAttribute(
                "style",
                "font-size:28px;font-weight:700;line-height:1.2;margin:0 0 28px 0;color:#e5e5e5;",
            )

            const parts = await Promise.all([
                mk("div", "usc-wrap"),
                mk("div", "usc-track"),
                mk("div", "usc-nav usc-prev", "\u2039"),
                mk("div", "usc-nav usc-next", "\u203A"),
            ])
            const wrap = parts[0], track = parts[1], prev = parts[2], nextBtn = parts[3]

            const cards = await Promise.all(items.map((m: any) => buildCard(m, fallbackLabel)))
            for (let i = 0; i < cards.length; i++) {
                track.append(cards[i])
            }
            wrap.append(track)
            wrap.append(prev)
            wrap.append(nextBtn)

            const state: RowState = {
                sectionEl: section,
                wrapEl: wrap,
                trackEl: track,
                curOffset: 0,
                paused: false,
                sliding: false,
                count: items.length,
                intervalMs: intervalMs,
                lastAt: Date.now(),
            }
            activeRows[rowKey] = state

            wrap.addEventListener("mouseenter", () => { state.paused = true })
            wrap.addEventListener("mouseleave", () => { state.paused = false })
            prev.addEventListener("click", () => { slideRow(rowKey, -1) })
            nextBtn.addEventListener("click", () => { slideRow(rowKey, 1) })

            if (includeStyle) {
                const styleEl = await ctx.dom.createElement("style")
                styleEl.setText(CSS)
                section.append(styleEl)
            }
            section.append(heading)
            section.append(wrap)

            if (insertAfterHeading) {
                const target = await findSectionToInsertAfter(insertAfterHeading)
                if (target) {
                    target.after(section)
                    log("inserted '" + rowKey + "' after '" + insertAfterHeading + "'")
                    return
                }
            }

            if (atEnd) {
                // After the last native section (or after our previous "end" row).
                const target = lastEndSection || (await findLastNativeSection())
                if (target) {
                    target.after(section)
                    lastEndSection = section
                    log("inserted '" + rowKey + "' at the end of the page")
                    return
                }
            }

            let anchor: any = null
            for (let i = 0; i < ANCHOR_SELECTORS.length; i++) {
                anchor = await ctx.dom.queryOne(ANCHOR_SELECTORS[i])
                if (anchor) break
            }
            if (anchor) {
                anchor.append(section)
                if (atEnd) lastEndSection = section
                log("appended '" + rowKey + "' at end of <" + (ANCHOR_SELECTORS[0]) + ">")
            } else {
                section.remove()
                delete activeRows[rowKey]
            }
        }

        async function findSectionToInsertAfter(targetHeading: string): Promise<any> {
            const heads = await ctx.dom.query(HEADING_SEL)
            const texts: string[] = []
            for (let i = 0; i < heads.length; i++) {
                texts.push(((await heads[i].getText()) || "").trim())
            }
            let idx = -1
            for (let i = 0; i < texts.length; i++) {
                if (texts[i] === targetHeading) {
                    idx = i
                    break
                }
            }
            if (idx === -1) return null

            const nextText = idx + 1 < texts.length ? texts[idx + 1] : ""
            let cur = heads[idx]
            for (let level = 0; level < 12; level++) {
                const parent = await cur.getParent()
                if (!parent) return null
                if (nextText) {
                    const ph = await parent.query(HEADING_SEL)
                    for (let j = 0; j < ph.length; j++) {
                        const t = ((await ph[j].getText()) || "").trim()
                        if (t === nextText) return cur
                    }
                }
                cur = parent
            }
            return null
        }

        async function findLastNativeSection(): Promise<any> {
            const heads = await ctx.dom.query(HEADING_SEL)
            let items: { el: any; text: string }[] = []
            for (let i = 0; i < heads.length; i++) {
                const t = ((await heads[i].getText()) || "").trim()
                if (!t) continue
                if (t.indexOf("Upcoming Season") === 0 || t === "Newly Added") continue // our own rows
                items.push({ el: heads[i], text: t })
            }
            // Section titles are usually one tag type (h2); card titles etc. must not count.
            const h2 = items.filter((x) => String(x.el.tagName || "").toLowerCase() === "h2")
            if (h2.length > 0) items = h2
            log("section headings: " + items.map((x) => x.text).join(" | "))
            if (items.length === 0) return null

            const prevText = items.length > 1 ? items[items.length - 2].text : ""
            let cur = items[items.length - 1].el
            if (!prevText) return null
            for (let level = 0; level < 12; level++) {
                const parent = await cur.getParent()
                if (!parent) return null
                const ph = await parent.query(HEADING_SEL)
                for (let j = 0; j < ph.length; j++) {
                    const t = ((await ph[j].getText()) || "").trim()
                    if (t === prevText) return cur
                }
                cur = parent
            }
            return null
        }

        // ------------------------------------------------------------------
        // INJECTION & NAVIGATION
        // ------------------------------------------------------------------

        async function inject() {
            if (injecting) return
            injecting = true
            try {
                removeAllRows()
                const path = currentPath
                const settings = getSettings()
                log("settings: " + JSON.stringify(settings))

                const wantUpcoming =
                    (path === "/discover" && settings.upcomingOnDiscover) ||
                    (path === "/" && settings.upcomingOnHome)
                const wantNewly =
                    (path === "/discover" && settings.newlyAddedOnDiscover) ||
                    (path === "/" && settings.newlyAddedOnHome)

                if (!wantUpcoming && !wantNewly) return

                entryMap = readCollection(false)
                const autoplayMs = Math.round((path === "/" ? settings.autoplayHomeSec : settings.autoplayDiscoverSec) * 1000)
                let styleInjected = false

                if (wantUpcoming) {
                    await loadUpcomingItems(settings)
                    if (currentPath !== path) return
                    const filtered = applyListBehavior(upcomingCache, settings.inListBehavior)
                    await buildAndInsertRow(
                        "upcoming",
                        "Upcoming Season" + (upcomingLabel ? " · " + upcomingLabel : ""),
                        filtered,
                        upcomingLabel,
                        path === "/discover" ? AFTER_HEADING : null,
                        !styleInjected,
                        path === "/",
                        autoplayMs,
                    )
                    styleInjected = true
                }

                if (wantNewly) {
                    await loadNewlyAddedItems(settings)
                    if (currentPath !== path) return
                    const filtered = applyListBehavior(newlyCache, settings.inListBehavior)
                    await buildAndInsertRow(
                        "newly-added",
                        "Newly Added",
                        filtered,
                        "AniList",
                        null,
                        !styleInjected,
                        true,
                        autoplayMs,
                    )
                    styleInjected = true
                }
            } catch (e) {
                console.error("[upcoming-season] inject failed: " + e)
            } finally {
                injecting = false
            }
        }

        async function verifyInjected() {
            if ((currentPath !== "/discover" && currentPath !== "/") || injecting) return
            const existing = await ctx.dom.queryOne("[data-usc-row]")
            if (!existing) {
                log("rows missing after render, re-injecting")
                await inject()
            }
        }

        ctx.screen.onNavigate((e) => {
            currentPath = e.pathname
            log("navigate: " + e.pathname)

            if (e.pathname === "/discover" || e.pathname === "/") {
                ctx.setTimeout(() => {
                    if (currentPath === e.pathname) {
                        inject()
                        ctx.setTimeout(() => verifyInjected(), 2000)
                        ctx.setTimeout(() => verifyInjected(), 6000)
                    }
                }, 600)
            } else {
                removeAllRows()
            }
        })

        ctx.dom.onReady(() => {
            ctx.screen.loadCurrent()
        })
    })
}
