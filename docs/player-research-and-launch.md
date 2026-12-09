# Player research and launch strategy for Patna Simulation

A Patna resident should recognize an evening on Ganga Path. Someone who has never visited Bihar should be able to open the same link, take the wheel, and enjoy the trip. The first product milestone is one journey people finish, repeat, and send to a friend. A longer-term ranking goal is to lead a named browser portal's driving category for 30 consecutive days. Pick the portal and observable ranking before tracking it. CrazyGames identifies play count, playtime, retention, conversion, and player feedback among its ranking signals. [CrazyGames developer FAQ](https://docs.crazygames.com/faq/)

## What players described

| Evidence | Experiment for Patna |
|---|---|
| Residents describe riding beside the Ganga, feeling the breeze, sitting on benches, and finding chai near the food stalls. [Ganga Path discussion](https://www.reddit.com/r/Patna/comments/1ygh1hi/ganga_path_is_kinda_awesome/) · [Chai spots discussion](https://www.reddit.com/r/Patna/comments/1vmampb/patnaites_share_your_most_niche_spot_for_chai/) | Let players pull over and step out. Make the change audible as the engine quiets, traffic recedes and the stall comes into earshot. Ask local testers which spot they recognize before showing its name. |
| Slow Roads players noticed small details such as road reflectors. One wanted a town or gas station to pass; another immediately tried driving fast and jumping. [Slow Roads launch discussion](https://www.reddit.com/r/playmygame/comments/yap044/slowroadsio_endlessly_procedurallygenerated/) | Make the first destination visible and optional. Test the player who drives straight past it or hits the first barrier. Recovery should be quick and understandable. |
| An Asli India Drive player liked the vehicle names and commentary but still found steering too sensitive after adjusting it. [Player and developer exchange](https://www.reddit.com/r/AndroidGaming/comments/1xitkfy/dev_asli_india_drive_an_endless_driving_game_on_a/) | Ask ten first-time phone players to take a bend, overtake an auto, and park. Observe repeated steering corrections, missed brake presses and accidental camera movement. |
| A player described taking a small car to points of interest for photos. Motor Town gives players passenger and delivery jobs; Drive Freedom already offers city stunts, missions and upgrades in the browser. [Driving-game discussion](https://www.reddit.com/r/ShouldIbuythisgame/comments/1ri9m59/driving_games_where_you_just_drive_not_racing/) · [Motor Town](https://store.steampowered.com/app/1369670/Motor_Town_Behind_The_Wheel/) · [Drive Freedom](https://poki.com/en/g/drive-freedom) | Prototype one photo stop and one passenger trip. Compare how often players voluntarily choose another drive after each. |

These accounts are qualitative leads. Use observed behavior in Patna playtests to decide which ideas merit more development.

## First playable trip

**Sunset Chai Run** starts the player behind the wheel on Marine Drive with the river visible. Show the driving control first. Once the car moves, a passenger asks, “Chai by the river?” Free driving remains available.

1. Mark a safe pull-off with a lit stall, a recognizable sign and useful Hindi and English cues. Watch whether players spot it from the driver's seat.
2. Give parking a payoff. The player can step out, hear the riverside ambience and take a postcard from their own camera view.
3. Prototype a postcard link that opens the same public location, weather, time and camera angle. Give its recipient one action, **Drive from here**. Measure how often recipients actually drive.
4. Offer a rainy return journey or a separate Patna Junction walk from the forecourt to the station entrance. Check whether players choose that second trip before expanding the vehicle roster, adding multiplayer, or building more city districts.

## Benchmarks and launch decisions

Poki suggests aiming for at least 65% conversion to play and 10 or more minutes of average playtime for management and simulation games. Its conversion metric counts visitors who reach the first gameplay-start event. CrazyGames defines gameplay conversion as the share of page visits that reach at least one minute of play. Label reports with the platform and denominator so the two percentages remain interpretable. [Poki test-results guide](https://developers.poki.com/guide//reading-results) · [CrazyGames data dictionary](https://docs.crazygames.com/resources/data-dictionary/)

Poki reports that Madbox reduced one web build to 6 MB, with median loading time reaching 3.7 seconds and conversion to play reaching 72%. An earlier Patna Compact desktop run took roughly 33 seconds to reach the ready screen. These are different games, devices and endpoints. Establish Patna's current baseline on a cold phone connection and measure through the first actual movement. [Poki case study](https://poki.com/blog/what-makes-high-quality-browser-game)

| Proposed release gate | How to measure it |
|---|---|
| First drive | Target under 10 seconds from opening the link to steering on a named midrange Android device and defined connection. Record first input and first vehicle movement separately. |
| Touch handling | Aim for at least 8 of 10 first-time testers taking the bend and parking without coaching. Record where each player struggles. |
| Sustained play | Drive for 20 minutes on physical Android and iPhone hardware. Target 30 FPS with 95% of active frame intervals under 40 ms. Compare the first and final five minutes and record stalls or unexpected reloads. |
| Return visits | Report voluntary second trips and day-1/day-7 return by device and acquisition source. Establish a baseline before setting a retention threshold. |
| Sharing | Compare new recipients who start driving per 100 players for a plain game link and a playable postcard. |

## Audience and distribution

**Recruit three groups of ten.** Give Patna residents, Indian driving-game players from outside Bihar, and international players unfamiliar with Patna the same link without a spoken tutorial. Ask locals what feels geographically or culturally wrong. Watch whether newcomers understand the destination and controls. Use this small sample to find repeated usability problems; estimate retention from a larger release cohort.

**Test two gameplay clips.** Film the sunset pull-off and a monsoon station arrival. Link each clip directly to its playable scene. Compare visitors reaching one minute of play per 1,000 impressions, keeping audience and placement comparable. In communities that permit playtest requests, ask a single question such as “Where did you first lose control of the car?”

**Test a portal once the trip holds attention.** Poki offers player-fit and web-fit tests; CrazyGames offers a limited Basic Launch. Test a bundled weather preset because Poki blocks external requests by default. Record the results for each platform separately. [Poki web-fit test](https://developers.poki.com/guide/web-fit-test) · [Poki requirements](https://developers.poki.com/guide/requirements-quality) · [CrazyGames launch process](https://docs.crazygames.com/requirements/intro/)

The suggested order is phone handling, one memorable route, fast first entry, a voluntary second trip, then broader distribution. Use the [open-world design guide](open-world-design.md) for route construction and streaming, and the [contributor checklist](../CHECKLIST.md) for implementation and verification.
