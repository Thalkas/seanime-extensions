/// <reference path="./plugin.d.ts" />
/// <reference path="./system.d.ts" />
/// <reference path="./app.d.ts" />
/// <reference path="./core.d.ts" />

/**
 * Upcoming Season (Discover)
 *
 * Adds a row "Upcoming season · Winter 2027" with the anime of the NEXT season
 * to the Discover page. Data comes from AniList via $anilist.listAnime.
 *
 * Season convention: Jan-Mar = Winter, Apr-Jun = Spring, Jul-Sep = Summer, Oct-Dec = Fall.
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
            "format_in:[TV,TV_SHORT,MOVIE,ONA],sort:POPULARITY_DESC){" +
            "id format episodes averageScore bannerImage " +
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

        const CSS =
            ".usc{position:relative;flex:0 0 250px;width:250px;height:410px;cursor:pointer}" +
            ".usc-pop{position:absolute;top:0;left:0;right:0;bottom:0;display:flex;flex-direction:column;" +
            "padding:8px;box-sizing:border-box;background:#0b0b0b;border:1px solid #262626;border-radius:12px;" +
            "opacity:0;visibility:hidden;transition:opacity .15s ease;z-index:5}" +
            ".usc:hover .usc-pop{opacity:1;visibility:visible}" +
            ".usc-ban{position:relative;height:104px;border-radius:8px;overflow:hidden;background:#161616;flex:0 0 auto}" +
            ".usc-ban img{width:100%;height:100%;object-fit:cover;display:block}" +
            ".usc-ban:after{content:'';position:absolute;top:0;left:0;right:0;bottom:0;" +
            "background:linear-gradient(to bottom,rgba(11,11,11,0) 45%,#0b0b0b 100%)}" +
            ".usc-prog{position:absolute;left:8px;bottom:6px;font-size:15px;font-weight:700;color:#d4d4d4;z-index:1}" +
            ".usc-t{margin-top:10px;text-align:center;font-size:17px;font-weight:700;line-height:1.25;color:#ece9ff;" +
            "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}" +
            ".usc-s{margin-top:4px;text-align:center;font-size:12.5px;color:#7d7d7d;white-space:nowrap;" +
            "overflow:hidden;text-overflow:ellipsis}" +
            ".usc-d{margin-top:8px;text-align:center;font-size:14.5px;color:#9a9a9a}" +
            ".usc-w{margin-top:12px;height:36px;border-radius:8px;background:#1f1f1f;color:#e8e8e8;display:flex;" +
            "align-items:center;justify-content:center;font-weight:600;font-size:14px;flex:0 0 auto}" +
            ".usc-w:hover{background:#2b2b2b}" +
            ".usc-st{margin-top:10px;text-align:center;font-size:13px;color:#777}" +
            ".usc-b{margin-top:auto;display:flex;align-items:center;gap:8px;padding:0 2px 2px 2px}" +
            ".usc-add{width:34px;height:34px;border-radius:50%;background:#1a1a1a;border:1px solid #262626;color:#bbb;" +
            "display:flex;align-items:center;justify-content:center;font-size:18px;cursor:pointer}" +
            ".usc-add:hover{background:#2a2a2a}" +
            ".usc-sc{height:30px;padding:0 14px;border-radius:15px;border:1px solid #262626;background:#111;" +
            "color:#5fb98a;font-weight:700;font-size:15px;display:flex;align-items:center}"

        const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

        function startText(m: any): string {
            const d = m.startDate || {}
            if (!d.year) return "Not yet released"
            let t = ""
            if (d.month) t += MONTHS[d.month - 1] + " "
            if (d.day) t += d.day + ", "
            return "Starts " + t + d.year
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

            const els = await Promise.all([
                mk("div", "usc"),                                   // 0 card
                mk("img", ""),                                      // 1 poster
                mk("div", "", main),                                // 2 title under poster
                mk("div", "", cachedLabel),                         // 3 subtitle under poster
                mk("div", "usc-pop"),                               // 4 popup
                mk("div", "usc-ban"),                               // 5 banner box
                mk("img", ""),                                      // 6 banner img
                mk("div", "usc-prog", "0/" + (m.episodes || "?")),  // 7 progress
                mk("div", "usc-t", main),                           // 8 popup title
                mk("div", "usc-s", sub),                            // 9 popup subtitle
                mk("div", "usc-d", cachedLabel + " - " + formatText(m.format)), // 10 date line
                mk("div", "usc-w", "\u25B6  Watch"),               // 11 watch button
                mk("div", "usc-st", startText(m)),                  // 12 status line
                mk("div", "usc-b"),                                 // 13 bottom row
                mk("div", "usc-add", "+"),                          // 14 add button
                mk("div", "usc-sc", "\u2661 " + (m.averageScore ? (m.averageScore / 10).toFixed(1) : "")), // 15 score
            ])
            const card = els[0], poster = els[1], pTitle = els[2], pSub = els[3], pop = els[4]
            const ban = els[5], banImg = els[6], prog = els[7], title = els[8], psub = els[9]
            const date = els[10], watch = els[11], status = els[12], bottom = els[13]
            const add = els[14], score = els[15]

            poster.setAttribute("src", cover)
            poster.setAttribute("alt", main)
            poster.setAttribute("loading", "lazy")
            poster.setAttribute(
                "style",
                "width:250px;height:333px;object-fit:cover;border-radius:8px;display:block;background:#1a1a1a;",
            )
            pTitle.setAttribute(
                "style",
                "margin-top:10px;font-size:15px;font-weight:600;line-height:1.3;color:#e5e5e5;" +
                    "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;",
            )
            pSub.setAttribute("style", "margin-top:4px;font-size:14px;color:#8a8a8a;")

            banImg.setAttribute("src", banner)
            banImg.setAttribute("alt", main)
            ban.append(banImg)
            ban.append(prog)

            pop.append(ban)
            pop.append(title)
            if (sub) pop.append(psub)
            pop.append(date)
            pop.append(watch)
            pop.append(status)
            bottom.append(add)
            if (m.averageScore) bottom.append(score)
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

            add.addEventListener("click", () => {
                try {
                    $anilist.addMediaToCollection([id])
                    $anilist.refreshAnimeCollection()
                    add.setText("\u2713")
                    ctx.toast.info("Added to Planning: " + main)
                } catch (e) {
                    console.error("[upcoming-season] add failed: " + e)
                    ctx.toast.error("Could not add to your list")
                }
            })

            return card
        }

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
                await loadItems()
                if (cachedItems.length === 0) {
                    log("no items, nothing to inject")
                    return
                }

                const section = await ctx.dom.createElement("div")
                section.setAttribute(SECTION_ATTR, "1")
                section.setAttribute("style", "padding:24px 32px 8px 32px;")

                const heading = await ctx.dom.createElement("h2")
                heading.setText("Upcoming Season")
                heading.setAttribute(
                    "style",
                    "font-size:28px;font-weight:700;line-height:1.2;margin:0;color:#e5e5e5;",
                )

                const bar = await ctx.dom.createElement("div")
                bar.setAttribute(
                    "style",
                    "width:48px;height:3px;border-radius:2px;margin:8px 0 24px 0;" +
                        "background:linear-gradient(90deg,#f472b6,#fb923c);",
                )

                const row = await ctx.dom.createElement("div")
                row.setAttribute(
                    "style",
                    "display:flex;align-items:flex-start;gap:16px;overflow-x:auto;padding-bottom:12px;scrollbar-width:none;",
                )

                const cards = await Promise.all(cachedItems.map((m: any) => buildCard(m)))
                for (let i = 0; i < cards.length; i++) {
                    row.append(cards[i])
                }

                const styleEl = await ctx.dom.createElement("style")
                styleEl.setText(CSS)
                section.append(styleEl)
                section.append(heading)
                section.append(bar)
                section.append(row)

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
