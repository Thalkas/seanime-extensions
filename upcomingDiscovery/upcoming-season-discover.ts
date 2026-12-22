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
            "id format title{romaji english userPreferred} coverImage{large extraLarge}" +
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

        async function buildCard(m: any) {
            const card = await ctx.dom.createElement("div")
            card.setAttribute(
                "style",
                "flex:0 0 auto;width:150px;cursor:pointer;",
            )

            const img = await ctx.dom.createElement("img")
            img.setAttribute("src", pickCover(m))
            img.setAttribute("alt", pickTitle(m))
            img.setAttribute("loading", "lazy")
            img.setAttribute(
                "style",
                "width:150px;height:215px;object-fit:cover;border-radius:8px;display:block;background:#222;",
            )

            const title = await ctx.dom.createElement("div")
            title.setText(pickTitle(m))
            title.setAttribute(
                "style",
                "margin-top:6px;font-size:13px;font-weight:600;line-height:1.25;" +
                    "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;",
            )

            card.append(img)
            card.append(title)

            const id = m.id
            card.addEventListener("click", () => {
                ctx.screen.navigateTo("/entry", { id: String(id) })
            })

            return card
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

                let anchor: any = null
                for (let i = 0; i < ANCHOR_SELECTORS.length; i++) {
                    anchor = await ctx.dom.queryOne(ANCHOR_SELECTORS[i])
                    if (anchor) {
                        log("anchor: " + ANCHOR_SELECTORS[i])
                        break
                    }
                }
                if (!anchor) {
                    log("no anchor found")
                    return
                }

                const section = await ctx.dom.createElement("div")
                section.setAttribute(SECTION_ATTR, "1")
                section.setAttribute("style", "padding:24px 16px 8px 16px;")

                const heading = await ctx.dom.createElement("h2")
                heading.setText("Upcoming season · " + cachedLabel)
                heading.setAttribute(
                    "style",
                    "font-size:22px;font-weight:700;margin:0 0 12px 0;",
                )

                const row = await ctx.dom.createElement("div")
                row.setAttribute(
                    "style",
                    "display:flex;gap:12px;overflow-x:auto;padding-bottom:12px;",
                )

                for (let i = 0; i < cachedItems.length; i++) {
                    const card = await buildCard(cachedItems[i])
                    row.append(card)
                }

                section.append(heading)
                section.append(row)

                // The user may have left Discover while we were building the row.
                if (currentPath !== "/discover") {
                    section.remove()
                    return
                }

                if (POSITION === "prepend") {
                    const children = await anchor.getChildren()
                    if (children && children.length > 0) {
                        children[0].before(section)
                    } else {
                        anchor.append(section)
                    }
                } else {
                    anchor.append(section)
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
