# Interactive molar guide

Open [/en/education](http://localhost:3000/en/education) or [/fa/education](http://localhost:3000/fa/education) on the development server. The first example shows decay in dentin so a patient can immediately compare a filling with a deeper cavity. The healthy reference precedes the seven numbered examples.

## Homepage

The [English](http://localhost:3000/en) and [Persian](http://localhost:3000/fa) homepages share the full guide’s molar, animation sequences, translations and relative cost levels. The opening tooth moves to the center before the cutaway begins. Scrolling then takes visitors through a healthy tooth and seven stages of decay.

Each stage shows the current condition and animates a possible treatment. A sweep across the model restores the starting condition before showing a possible outcome without treatment. The next stage starts on that same tooth. Scrolling up reverses the sequence. Reduced motion uses discrete views. Devices without WebGL 2 use the prerendered images for each stage and outcome. Visitors can open the full guide at the same stage for manual playback and rotation, for example [stage 4](http://localhost:3000/en/education#stage-4).

## Scope and review

This is a general educational illustration based on the supplied sketch. The seven numbers are navigation aids. They do not represent a clinical grading system, elapsed time, a prediction or a diagnosis. A dentist needs to assess lesion activity, depth, pulp health, restorability and patient circumstances. The illustrated plan represents one option. Clinical sign-off of the model and both translations is outstanding. Review these materials before clinical use.

There is no connection to uploaded radiographs, private records or fees.

## Anatomy and visual decisions

- A permanent mandibular first molar matches the two-root outline of the sketch. The model uses nominal dimensions around 11 mm across the crown, 10.5 mm front to back, 7.5 mm from the cervical line to the highest cusp, and 14 mm from the cervical line to the longer root tip. The five cusps include a smaller distal cusp. Grooves converge toward an irregular central pit. The roots separate below a common trunk. The [molar drawing guide hosted by Mt. Hood Community College](https://mhcc.pressbooks.pub/app/uploads/sites/33/2021/09/4.15-Drawing-mandibular-1st-molar.pdf#page=4) informed these proportions.
- The light enamel covers the crown. Dentin forms most of the tooth. The cut surface shows the pulp chamber and paths through the roots, with stylized vessels and nerve fibers. A thin cementum layer covers the root. The supporting block depicts gingiva and a section through alveolar bone. The periodontal ligament is described in the guide. The socket margin, bone pores, vessels and interfaces are illustrative, with some features enlarged for visibility. See [dental histology](https://www.ncbi.nlm.nih.gov/books/NBK572055/) and [tooth support](https://www.ncbi.nlm.nih.gov/books/NBK279619/).
- The cutaway projects one path in each root into a common plane. It omits out-of-plane canals, accessory branches and individual variations. A [systematic review of 18,781 mandibular first molars](https://pubmed.ncbi.nlm.nih.gov/21092807/) found three canals in 61.3% and four in 35.7%. The guide explains this simplification in both languages.
- The textures, restoration colors and abscess size are teaching cues. A dark area alone cannot determine cavity depth or whether decay is active. The treatment view represents a possible result after treatment and healing. It does not show immediate resolution of infection.
- The cavity follows the central pit and grooves. Its opening, lateral spread under enamel, irregular floor, second affected surface and fractured cusps change the geometry. A chalky margin and warmer exposed dentin are shaded independently from the missing volume. The appearance follows the distinction between opacity, surface breakdown, dentin shadow and exposed dentin in the [ICCMS caries assessment guide](https://pmc.ncbi.nlm.nih.gov/articles/PMC4580843/).

## Timing and relative costs

The timing panel describes possible changes from the **selected** stage without treatment. Activity and progression vary. No duration shown is a recommended wait before dental care.

- Early mineral loss can stop or reverse. The [NIDCR explanation of the decay process](https://www.nidcr.nih.gov/health-info/tooth-decay/more-info/tooth-decay-process) and [overview of cavity formation](https://www.healthline.com/health/how-long-it-takes-for-a-cavity-to-form) inform the early example. A [four-year study in children](https://pubmed.ncbi.nlm.nih.gov/22821238/) documents variable progression by initial lesion severity, activity and surface.
- Decay can [spread more quickly through dentin](https://www.msdmanuals.com/home/mouth-and-dental-disorders/tooth-disorders/cavities). In [Swedish adolescents](https://pubmed.ncbi.nlm.nih.gov/18446024/), 9% of unrestored outer dentin lesions reached deep dentin over a median 1.2 years of observation. The 14 months in the guide is this rounded follow-up period. The study does not estimate an individual time to progression.
- A photograph cannot predict when the pulp will become affected or a tooth will fracture. [Cleveland Clinic](https://my.clevelandclinic.org/health/diseases/10943-abscessed-tooth) describes spread of an abscess over intervals ranging from days to months. Suspected abscess needs urgent care.

The two cost indicators compare the illustrated treatment now with the illustrated treatment at the following stage. The five levels are illustrative judgments about treatment complexity. They carry no monetary value or multiplier. Routine care has its own label. After the final stage, the necessary care depends on the extent of infection, so the cost is left open. Ask the treating dentist to review these comparisons for local practice.

## Animation

The WebGL player animates the decay front and treatment geometry in the selected view. Changing between outcomes first wipes back to the same starting tooth. Pause or scrub to inspect a frame while rotating, or replay the selected path. The camera settles at its original orientation when playback finishes. With reduced motion enabled the buttons go directly to the final illustration and playback is opt-in. Without WebGL the guide displays the matching stills.

The animation compresses multiple clinical visits, recovery and follow-up. It omits many steps of a procedure. Playback length has no relationship to clinical time. Keep the localized phase captions in sync with the cues in `motion.ts` and the corresponding geometry in `model.ts`.

## How the seven examples relate to care

| Example | What the comparison shows | Evidence for the choice |
| --- | --- | --- |
| 1. Early mineral loss | Intact enamel can regain minerals. The blue surface layer shows a possible sealant for a vulnerable groove. | [NIDCR on early decay](https://www.nidcr.nih.gov/health-info/tooth-decay), [ADA on sealants](https://www.ada.org/resources/ada-library/oral-health-topics/dental-sealants) |
| 2. Small cavity | A break in the surface may need a small filling. | [NIDCR on fillings](https://www.nidcr.nih.gov/health-info/dental-fillings) |
| 3. Decay in dentin | The lesion extends beneath the enamel. A composite restoration replaces the damaged area. | [ADA restorative guideline](https://pubmed.ncbi.nlm.nih.gov/37380250/) |
| 4. Deep cavity | The example adds another affected surface and a weakened cusp. Conserving tissue near a healthy pulp and covering the weak area with an onlay may be possible. | [ADA on conservative tissue removal](https://pubmed.ncbi.nlm.nih.gov/37380250/), [NHS on onlays](https://www.nhsbsa.nhs.uk/sites/default/files/2021-04/Article_2_Inlays_And_Onlays_Guidance_Final_V4.pdf) |
| 5. Pulp damage | In a restorable tooth with significant pulp disease, a dentist may clean and seal the canals and protect the molar with a crown. | [American Association of Endodontists treatment guide](https://www.aae.org/patients/root-canal-treatment/what-is-a-root-canal/root-canal-explained/) |
| 6. Abscess | A suspected abscess needs urgent attention. Drainage, root canal treatment and restoration may preserve the tooth. A post is an option if little structure remains to retain the repair. | [NHS urgent care advice](https://www.nhs.uk/conditions/dental-abscess/), [AAE on post placement](https://www.aae.org/patients/root-canal-treatment/what-is-a-root-canal/root-canal-explained/) |
| 7. Loss of the crown | Remaining roots can still harbor infection. The untreated view shows possible spread. If removal is necessary, a replacement implant with an abutment and crown is one option for a suitable candidate. | [AAE on the limits of restoration](https://www.aae.org/patients/root-canal-treatment/what-is-a-root-canal/root-canal-explained/), [FDA on implants and candidacy](https://www.fda.gov/medical-devices/dental-devices/dental-implants-what-you-should-know) |

## Editing and verification

- Edit the bilingual content in `apps/web/src/messages/molar/{en,fa}.json`. Index 0 is the healthy example. The seven numbered items each have three descriptions. The untreated view moves the model ahead one example, retaining the original stage for comparison. Internal view 8 only represents the possible spread of an existing infection.
- The source in `apps/web/src/site/molar/` defines implicit 3D surfaces, procedural materials and lighting in WebGL 2. The camera rotates around the volume. The front cut plane exposes a relief of the internal anatomy. The model is rendered on demand, with lower resolution during interaction. Landmarks follow the same orthographic projection and hide at extreme angles or high zoom.
- The 32 transparent stills and eight thumbnails in `apps/web/public/molar/` are the initial server-rendered images and the fallback for missing or lost WebGL contexts. They were made from this same model with `scripts/render-molar.mjs` of the original website project (`varannik/DM`), which was not carried over. Render them again after a change to geometry, shading or camera defaults.
- Run the web tests and `e2e/site.spec.ts`. Verify the resting camera, labels and restored shapes visually after changing the model. Check both directions and test touch devices before patient use.
