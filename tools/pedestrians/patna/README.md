# Five Patna hero pedestrians

Art direction and asset brief for the first five approval characters. The test captures show the current assets on the Collectorate promenade and establish what the replacements need to improve. There are five open hero slots.

## Casting and wardrobe

Cast adults who live in Patna or nearby in Bihar and bring variation in age, height, build, skin tone, facial structure and hair. Use each person's proportions and features from capture. Ask them to bring clothes they actually wear in the relevant setting, then have a Patna reviewer check the lineup. The local references inform outfits and context. The people in them are separate from the people to be cast.

| Hero | Wardrobe and silhouette | Local reference |
| --- | --- | --- |
| College student | Adult woman in a comfortable cotton salwar-kameez with a simple dupatta, worn flats, tied-back hair and a used backpack. Use an unbranded outfit for the street. | [Patna Women’s College dress code](https://patnawomenscollege.in/rules-and-regulations/) and [campus photo gallery](https://patnawomenscollege.in/photo-gallery/). The uniform is specific to that campus. |
| Office commuter | Middle-aged man in a plain or small-check button-front shirt, tucked into straight trousers with a plain belt and practical shoes. A cloth lunch bag or slim shoulder bag is optional. | [Patna street photograph](https://commons.wikimedia.org/wiki/File:Patna_(4140874384).jpg) for ordinary street silhouettes. Gather a current commuter reference at Bailey Road for fit and footwear. |
| Neighbourhood shopper | Middle-aged woman in an everyday cotton saree over a plain blouse, with sensible sandals, restrained jewellery and hair tied back. Preserve the actual pleats and pin placement on the pallu. | [Patna Women’s College IQAC report](https://content.patnawomenscollege.in/iqac/IQAC%20Report%202018-19.pdf#page=20) for drape and everyday fabric. Take current market wardrobe photos for the final outfit. |
| Older vendor | Older man in a light cotton shirt or simple kurta with breathable trousers or pajama and worn sandals. Use a plain towel or gamcha if it is part of the subject’s working clothes. | [Patna street-vendor field report](https://nasvinet.org/wp-content/uploads/2024/05/REPORT-PATNA.pdf#page=7) and [Bihar food vendor portrait](https://commons.wikimedia.org/wiki/File:Local_Samosa_shop_in_Bihar.jpg). |
| Traffic constable | Adult woman in the Patna traffic-service white shirt and dark blue trousers, fitted cap and black shoes. Match the cut and details against a current on-duty reference before committing the uniform. | [Patna traffic-police reporting](https://indianexpress.com/article/cities/patna/earlier-i-was-assisting-male-officers-now-there-is-great-responsibility-women-cops-get-full-charge-of-patna-traffic-during-day-9830882/) and [2025 uniform launch](https://www.prabhatkhabar.com/state/bihar/patna/the-look-and-style-of-patna-traffic-police-changed-this-uniform-came-with-a-new-logo). |

After approval, extend these visual standards to kurti wearers, kurta-pajama elders, auto and roadside workers, families, and general pedestrians. Review the additional roles before deriving wardrobe and crowd LODs. Each outfit here is a proposal for one wearer.

## Asset availability

- The existing Nodeaxis Indian models and MPFB cast support a local visual audit. The Nodeaxis patterned shirt has more face definition, and the saree reads at a distance. The close-ups expose flat or recessed eyes, hard hairlines or clumped hair, and waxy shading. The student reads as sportswear. The current constable reads as a dark generic uniform. The existing saree and two kurta assets have free-standard terms that limit distributing extractable model files. [Simulator asset credits](../../../CREDITS.md) · [Sketchfab license terms](https://sketchfab.com/licenses)
- IIIT Hyderabad’s scanned 3DHumans collection includes real Indian garment geometry, but faces are blurred and smoothed. Its publicly described samples cannot satisfy the close-up facial brief. [3DHumans dataset](https://cvit.iiit.ac.in/research/projects/cvit-projects/3dhumans)
- Renderpeople’s catalog is worth inspecting for regional wardrobe references. Its standard license restricts exposing individual extractable model files, which the simulator serves as GLBs. An appropriate asset would need a separate written browser-delivery grant. The published catalog did not establish a Patna-specific set of five. [Catalog](https://renderpeople.com/3d-people/) · [Terms, section 4.3(b)](https://renderpeople.com/general-terms-and-conditions/)
- The earlier HSRD-100 experiment loads only via its explicit review flag. The new baseline capture checks that the normal game requests zero files from that experiment.

## Recommended production workflow

1. Commission a five-adult capture with Patna casting and local wardrobe supervision. Get releases and supplier terms that cover game likeness use, edits and delivery of client-readable GLBs. Ask for a price on one pilot subject and the full five, with editable source delivery. A studio with verified body and head capture can quote regional casting separately. [ALTEM full-body capture capabilities](https://altem.com/heard-about-celebrity-3d-scanning-in-india-lately-heres-what-we-are-doing/)
2. Capture neutral body proportions in the approved clothes, a neutral head and open/closed eyelid poses, close hair references, both hands, and garment and shoe detail. Use synchronized calibrated views and diffuse or cross-polarized lighting for relightable colour. Photograph the saree and dupatta while standing and stepping so a modeller can preserve their drape during animation.
3. Deliver an editable high-resolution source, production topology, rigged meter-scale GLBs with the simulator's existing bone names, clean skin colour, normal and roughness maps, separate eyes and lids, and hair cards with actual strand alpha. Preserve the original body shapes. Fit cloth with skinning and deformation tests at elbows, knees, hips and saree pleats. Validate eye focus, a full blink, hand poses, and sole contact under the game’s own lighting.
4. Use the current animation loader and pool to review only those five at 1, 3 and 10 m. Compare 1 m portraits to each consenting subject’s matching camera view, 3 m to a standing and walking reference, and 10 m to the silhouette on the street. Have a Patna reviewer sign off on each role before any wider rollout. Optimized variants then reuse the current skinning, LOD and impostor budgets.

With a limited capture budget, get a high-resolution head and hands for the pilot and commission the body and clothes using measured proportions and texture photos from the same subject. Judge the pilot in-game before commissioning the remaining four.

## Capturing the local baseline

```sh
node tools/pedestrians/patna/capture.mjs
```

The capture stages five existing templates at the real Collectorate promenade and verifies 15 daylight images at 1920 × 1080. The recorded framebuffer and scene target are both 1920 × 1080. Results and diagnostics land in `.captures/patna-cast/baseline/`. Once candidates are loaded as simulator templates, pass their five distinct IDs as positional arguments to produce the same views under `.captures/patna-cast/candidates/`.

The fixture changes no production asset selection, navigation, reactions, density, animation budgets, or rendering LODs. Source models, photographs and releases from a commission belong in the approved asset workflow, separate from these baseline captures.
