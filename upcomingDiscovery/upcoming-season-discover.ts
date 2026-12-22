/// <reference path="./plugin.d.ts" />
/// <reference path="./system.d.ts" />
/// <reference path="./app.d.ts" />
/// <reference path="./core.d.ts" />

/**
- Upcoming Season (Discover)
 *
- Adds a row "Upcoming season · Winter 2027" with the anime of the NEXT season
- to the Discover page. Data comes from AniList via $anilist.listAnime.
 *
- Season convention: Jan-Mar = Winter, Apr-Jun = Spring, Jul-Sep = Summer, Oct-Dec = Fall.
 */
function init() {
    $ui.register((ctx) => {
        // ------------------------------------------------------------------
        // CONFIG
        // ------------------------------------------------------------------

        // Where the row is inserted. The first selector that matches is used.
        // If the row shows up in the wrong place, inspect the Discover page
        // (F12) and put the selector of the container with the rows first.
        const ANCHOR_SELECTORS = ["main", "body"]

        // "append"  = at the end of the anchor
        // "prepend" = at the very top of the anchor
        const POSITION: string = "append"

        const MAX_ITEMS = 40
        const CARD_W = 250
        const GAP = 16
        const AUTOPLAY_MS = 5000
        const PER_PAGE = 50
        const MAX_PAGES = 2
        const FORMATS = ["TV", "TV_SHORT", "MOVIE", "ONA"]
        const FAIL_COOLDOWN_MS = 5 * 60 * 1000
        const SECTION_ATTR = "data-upcoming-season"
        const DEBUG = true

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

        function log(msg: string) {
            if (DEBUG) console.log("[upcoming-season] " + msg)
        }

        // ------------------------------------------------------------------
        // DATA
        // ------------------------------------------------------------------

        // In-memory cache: lives until Seanime is closed (or the plugin is reloaded).
        // Leaving and re-entering Discover never calls AniList again.
        let cachedItems: any[] = []
        let cachedKey = ""
        let cachedLabel = ""
        let lastFailAt = 0

        const QUERY =
            "query($season:MediaSeason,$year:Int,$page:Int,$perPage:Int){" +
            "Page(page:$page,perPage:$perPage){" +
            "media(season:$season,seasonYear:$year,type:ANIME,isAdult:false," +
            "format_in:[TV,TV_SHORT,MOVIE,SPECIAL,OVA,ONA,MUSIC],sort:POPULARITY_DESC){" +
            "id format episodes averageScore popularity bannerImage " +
            "startDate{year month day} " +
            "title{romaji english userPreferred} coverImage{large extraLarge}" +
            "}}}"

        async function loadItems() {
            const next = getNextSeason(new Date())
            const key = next.season + next.year

            // Already loaded for this season -> no request at all.
            if (cachedItems.length > 0 && cachedKey === key) return

            // A recent request failed -> do not hammer AniList, wait for the cooldown.
            if (lastFailAt > 0 && Date.now() - lastFailAt < FAIL_COOLDOWN_MS) {
                log("skipping request, cooling down after a failure")
                return
            }

            try {
                // One single request, directly to AniList (no queue of Seanime's own limiter).
                const res: any = await ctx.fetch("https://graphql.anilist.co", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                    },
                    body: JSON.stringify({
                        query: QUERY,
                        variables: { season: next.season, year: next.year, page: 1, perPage: PER_PAGE },
                    }),
                })
                const json: any = await res.json()
                const media: any[] =
                    json && json.data && json.data.Page && json.data.Page.media ? json.data.Page.media : []

                if (media.length === 0) {
                    lastFailAt = Date.now()
                    log("empty/failed response: " + JSON.stringify(json && json.errors ? json.errors : json).slice(0, 300))
                    return
                }

                const FORMAT_ORDER: { [k: string]: number } = {
                    MOVIE: 1,
                    TV: 2,
                    ONA: 3,
                    TV_SHORT: 4,
                    OVA: 5,
                    SPECIAL: 6,
                    MUSIC: 7,
                }

                media.sort((a: any, b: any) => {
                    const fa = FORMAT_ORDER[a.format] || 99
                    const fb = FORMAT_ORDER[b.format] || 99
                    if (fa !== fb) return fa - fb
                    return (b.popularity || 0) - (a.popularity || 0)
                })

                cachedItems = media.slice(0, MAX_ITEMS)
                cachedKey = key
                cachedLabel = seasonLabel(next.season) + " " + next.year
                lastFailAt = 0
                log("loaded " + cachedItems.length + " items for " + cachedLabel + " (cached until app closes)")
            } catch (e) {
                lastFailAt = Date.now()
                console.error("[upcoming-season] request failed: " + e)
            }
        }

        // ------------------------------------------------------------------
        // DOM
        // ------------------------------------------------------------------

        let currentPath = ""
        let injecting = false
        let sectionEl: any = null

        function removeSection() {
            if (sectionEl) {
                try {
                    sectionEl.remove()
                } catch (e) {
                    // element may already be gone
                }
                sectionEl = null
            }
            wrapEl = null
            trackEl = null
            curOffset = 0
        }

        function pickTitle(m: any): string {
            const t = m.title || {}
            return t.userPreferred || t.english || t.romaji || "Unknown"
        }

        function pickCover(m: any): string {
            const c = m.coverImage || {}
            return c.large || c.extraLarge || c.medium || ""
        }

        const AFTER_HEADING = "Best of Last Season"
        const HEADING_SEL = "h1,h2,h3,h4,h5,h6"


        // ---- icons (inline SVG as CSS background, so no extra DOM elements are needed) ----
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

        const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

        function startText(m: any): string {
            const d = m.startDate || {}
            if (!d.year) return "Not yet released"
            let t = ""
            if (d.month) t += MONTHS[d.month - 1] + " "
            if (d.day) t += d.day + ", "
            return "Starts " + t + d.year
        }

        const STATUS_LABELS: { [k: string]: string } = {
            CURRENT: "Currently watching",
            PLANNING: "Planning",
            COMPLETED: "Completed",
            PAUSED: "Paused",
            DROPPED: "Dropped",
            REPEATING: "Rewatching",
        }
        function statusLabel(st: string): string {
            return STATUS_LABELS[st] || st || ""
        }

        // ---- user's AniList list (read from Seanime's cache, no extra request) ----
        let entryMap: { [id: number]: any } = {}
        let cardRefs: { [id: number]: any } = {}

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
            const ref = cardRefs[id]
            if (!ref) return
            const e = entryMap[id]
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

        function formatText(f: string): string {
            return f === "TV_SHORT" ? "TV SHORT" : f || ""
        }

        // Creates an element with a class and (optionally) text. Returned as a promise so that
        // all elements of a card can be created in parallel (one network round trip, not 15).
        function mk(tag: string, cls: string, text?: string): Promise<any> {
            return ctx.dom.createElement(tag).then((el: any) => {
                if (cls) el.setAttribute("class", cls)
                if (text) el.setText(text)
                return el
            })
        }

        async function buildCard(m: any) {
            const id = m.id
            const main = pickTitle(m)
            const t = m.title || {}
            const sub = t.english && t.english !== main ? t.english : (t.romaji && t.romaji !== main ? t.romaji : "")
            const cover = m.coverImage ? (m.coverImage.extraLarge || m.coverImage.large || "") : ""
            const banner = m.bannerImage || cover
            const open = () => ctx.screen.navigateTo("/entry", { id: String(id) })
            const score = m.averageScore ? m.averageScore / 10 : 0
            const entry = entryMap[id]

            const els = await Promise.all([
                mk("div", "usc"),                                            // 0 card
                mk("img", ""),                                               // 1 poster
                mk("div", "", main),                                         // 2 title under poster
                mk("div", "", cachedLabel),                                  // 3 subtitle under poster
                mk("div", "usc-pop"),                                        // 4 popup
                mk("div", "usc-ban"),                                        // 5 banner box
                mk("img", ""),                                               // 6 banner img
                mk("div", "usc-prog"),                                       // 7 progress
                mk("div", "usc-t", main),                                    // 8 popup title
                mk("div", "usc-s", sub),                                     // 9 popup subtitle
                mk("div", "usc-d", cachedLabel + " - " + formatText(m.format)), // 10 date line
                mk("div", "usc-w", "Watch"),                                 // 11 watch button
                mk("div", "usc-b"),                                          // 12 bottom row
                mk("div", entry ? "usc-add del" : "usc-add"),                // 13 add button
                mk("div", score >= 8.5 ? "usc-sc hi" : "usc-sc", score ? score.toFixed(1) : ""), // 14 score
                mk("span", "usc-p0", String(entry ? (entry.progress || 0) : 0)), // 15 progress watched
                mk("span", "usc-p1", "/" + (m.episodes || "?")),             // 16 progress total
                mk("div", "usc-st", entry ? statusLabel(entry.status) : ""), // 17 status
                mk("div", "usc-dt", startText(m)),                           // 18 start date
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

            // Navigation only on separate elements (no click bubbling onto the "+" button)
            poster.addEventListener("click", open)
            pTitle.addEventListener("click", open)
            ban.addEventListener("click", open)
            title.addEventListener("click", open)
            watch.addEventListener("click", open)

            cardRefs[id] = { add: add, st: st, dt: dt, p0: p0, m: m }
            add.addEventListener("click", () => {
                onAddClick(m)
            })

            return card
        }

        // ---- list actions: + adds to Planning, trash removes from the list ----
        function onAddClick(m: any) {
            const id = m.id
            console.log("[US] add start id=" + id, { title: pickTitle(m), inMap: !!entryMap[id], mapSize: Object.keys(entryMap).length })
        
            if (entryMap[id]) {
                console.log("[US] add -> already in map, going to delete id=" + id)
                deleteFromList(m)
                return
            }
        
            try {
                console.log("[US] add calling addMediaToCollection id=" + id)
                $anilist.addMediaToCollection([id])
                console.log("[US] add addMediaToCollection returned ok")
        
                console.log("[US] add calling refreshAnimeCollection id=" + id)
                $anilist.refreshAnimeCollection()
                console.log("[US] add refreshAnimeCollection returned ok")
        
                entryMap = readCollection(false)
                console.log("[US] add after readCollection(false) count=" + Object.keys(entryMap).length + " hasId=" + !!entryMap[id])
        
                refreshCard(id)
                console.log("[US] add refreshCard done id=" + id)
                ctx.toast.info("Added to Planning: " + pickTitle(m))
                console.log("[US] add SUCCESS id=" + id)
            } catch (e) {
                console.error("[US] add FAILED id=" + id, e)
                console.log("[US] add error string=" + String(e))
                console.log("[US] add error stack=" + (e as any)?.stack)
                ctx.toast.error("Could not add to your list")
            }
        }
        
        function deleteFromList(m: any) {
            const id = m.id
            const t0 = Date.now()
            let step = "start"
            console.log("[US] del start id=" + id, { mapEntry: entryMap[id], mapSize: Object.keys(entryMap).length })
        
            try {
                step = "fetch fresh collection"
                console.log("[US] del step=" + step + " id=" + id)
                $anilist.refreshAnimeCollection()
                const fresh = readCollection(true)
                console.log("[US] del fresh count=" + Object.keys(fresh).length + " hasId=" + !!fresh[id])
        
                const e: any = fresh[id]
                console.log("[US] del fresh entry id=" + id + " =>", e)
        
                if (e && Number(e.id) > 0) {
                    step = "deleteEntry(" + e.id + ")"
                    console.log("[US] del step=" + step + " entryId=" + e.id)
                    console.log("[US] Przed delete:", e.id, typeof e.id)
                    ;($anilist as any).deleteEntry(Number(id), Number(e.id))
                    console.log("[US] del deleteEntry returned ok")
        
                    step = "refresh after delete"
                    console.log("[US] del step=" + step)
                    $anilist.refreshAnimeCollection()
                    entryMap = readCollection(false)
                    console.log("[US] del after delete refresh count=" + Object.keys(entryMap).length + " stillThere=" + !!entryMap[id])
                } else {
                    console.log("[US] del no usable entry id id=" + id + " e=" + JSON.stringify(e))
                    entryMap = fresh
                }
        
                delete entryMap[id]
                step = "update card"
                console.log("[US] del step=" + step + " id=" + id)
                refreshCard(id)
                console.log("[US] del DONE id=" + id + " in " + (Date.now() - t0) + "ms")
                ctx.toast.info("Removed from your list: " + pickTitle(m))
            } catch (err) {
                console.error("[US] del FAILED at step='" + step + "' id=" + id, err)
                console.log("[US] del error string=" + String(err))
                console.log("[US] del error stack=" + (err as any)?.stack)
                console.log("[US] del state at failure id=" + id, { step, mapEntry: entryMap[id] })
                ctx.toast.error("Could not remove (" + step + ")")
            }
        }

        // ---- carousel (auto slide like the native rows) ----
        let wrapEl: any = null
        let trackEl: any = null
        let curOffset = 0
        let paused = false
        let sliding = false

        async function slide(dir: number) {
            if (!wrapEl || !trackEl || sliding) return
            sliding = true
            try {
                const w = parseFloat(String(await wrapEl.getComputedStyle("width"))) || 0
                const total = cachedItems.length * (CARD_W + GAP) - GAP
                const maxOff = Math.max(0, total - w)
                let next = curOffset + dir * (CARD_W + GAP)
                if (dir > 0 && curOffset >= maxOff - 1) next = 0
                else if (dir < 0 && curOffset <= 0) next = maxOff
                next = Math.max(0, Math.min(maxOff, next))
                curOffset = next
                trackEl.setStyle("transform", "translateX(" + -next + "px)")
            } catch (e) {
                // element vanished, ignore
            } finally {
                sliding = false
            }
        }

        ctx.setInterval(() => {
            if (!sectionEl || currentPath !== "/discover" || paused) return
            slide(1)
        }, AUTOPLAY_MS)

        // Finds the whole "Best of Last Season" block so our row can go right after it.
        async function findSectionToInsertAfter(): Promise<any> {
            const heads = await ctx.dom.query(HEADING_SEL)
            const texts: string[] = []
            for (let i = 0; i < heads.length; i++) {
                texts.push(((await heads[i].getText()) || "").trim())
            }
            log("headings: " + texts.join(" | "))

            let idx = -1
            for (let i = 0; i < texts.length; i++) {
                if (texts[i] === AFTER_HEADING) {
                    idx = i
                    break
                }
            }
            if (idx === -1) return null

            // Climb until the parent also contains the NEXT heading -> the child we came from
            // is the complete "Best of Last Season" block.
            const nextText = idx + 1 < texts.length ? texts[idx + 1] : ""
            let cur = heads[idx]
            for (let level = 0; level < 12; level++) {
                const parent = await cur.getParent()
                if (!parent) return null
                if (nextText) {
                    const ph = await parent.query(HEADING_SEL)
                    for (let j = 0; j < ph.length; j++) {
                        const t = ((await ph[j].getText()) || "").trim()
                        if (t === nextText) {
                            log("found block after climbing " + (level + 1) + " level(s)")
                            return cur
                        }
                    }
                }
                cur = parent
            }
            return null
        }

        async function inject() {
            if (injecting) return
            injecting = true
            try {
                removeSection()
                entryMap = readCollection(false)
                cardRefs = {}
                await loadItems()
                if (cachedItems.length === 0) {
                    log("no items, nothing to inject")
                    return
                }

                const section = await ctx.dom.createElement("div")
                section.setAttribute(SECTION_ATTR, "1")
                section.setAttribute("style", "padding:24px 0 8px 0;")

                const heading = await ctx.dom.createElement("h2")
                heading.setText("Upcoming Season")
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

                const cards = await Promise.all(cachedItems.map((m: any) => buildCard(m)))
                for (let i = 0; i < cards.length; i++) {
                    track.append(cards[i])
                }
                wrap.append(track)
                wrap.append(prev)
                wrap.append(nextBtn)

                wrap.addEventListener("mouseenter", () => { paused = true })
                wrap.addEventListener("mouseleave", () => { paused = false })
                prev.addEventListener("click", () => { slide(-1) })
                nextBtn.addEventListener("click", () => { slide(1) })

                const styleEl = await ctx.dom.createElement("style")
                styleEl.setText(CSS)
                section.append(styleEl)
                section.append(heading)
                section.append(wrap)

                wrapEl = wrap
                trackEl = track
                curOffset = 0
                paused = false

                // The user may have left Discover while we were building the row.
                if (currentPath !== "/discover") {
                    section.remove()
                    return
                }

                const target = await findSectionToInsertAfter()
                if (target) {
                    target.after(section)
                    log("inserted after '" + AFTER_HEADING + "'")
                } else {
                    // Fallback: end of the page
                    let anchor: any = null
                    for (let i = 0; i < ANCHOR_SELECTORS.length; i++) {
                        anchor = await ctx.dom.queryOne(ANCHOR_SELECTORS[i])
                        if (anchor) break
                    }
                    if (!anchor) {
                        log("no anchor found")
                        return
                    }
                    anchor.append(section)
                    log("'" + AFTER_HEADING + "' not found, appended at the end")
                }

                sectionEl = section
            } catch (e) {
                console.error("[upcoming-season] inject failed: " + e)
            } finally {
                injecting = false
            }
        }

        // If the page re-rendered and dropped our row, put it back (once).
        async function verifyInjected() {
            if (currentPath !== "/discover" || injecting) return
            const existing = await ctx.dom.queryOne("[" + SECTION_ATTR + "]")
            if (!existing) {
                log("row missing after render, re-injecting")
                await inject()
            }
        }

        // ------------------------------------------------------------------
        // NAVIGATION
        // ------------------------------------------------------------------

        ctx.screen.onNavigate((e) => {
            currentPath = e.pathname
            log("navigate: " + e.pathname)

            if (e.pathname === "/discover") {
                // Give the page a moment to render before touching it.
                ctx.setTimeout(() => {
                    if (currentPath === "/discover") {
                        inject()
                        ctx.setTimeout(() => {
                            verifyInjected()
                        }, 2000)
                    }
                }, 600)
            } else {
                removeSection()
            }
        })

        ctx.dom.onReady(() => {
            ctx.screen.loadCurrent()
        })
    })
}
