# Visual, sound and interaction design

Use the same stretch of road to judge art, controls and sound. On the proposed [Sunset Chai Run](game-design.md), the player must notice a pull-off at driving speed, brake, then find the stall on foot. The following are design and review criteria for that prototype.

## What the player sees and hears

| Viewpoint | Visual direction | Sound and camera direction |
|---|---|---|
| Driving beside the Ganga | Keep the river, horizon, carriageway edge and turn visible from the normal driving camera. Give the pull-off a silhouette the driver can recognize before the sign text becomes readable. | Keep the braking area in view through the bend. Engine pitch should communicate acceleration even when the player looks away from the speed display. |
| Parking at sunset | Use the stall awning and a readable sign to mark the entrance. Check that low sun, rain and a Low graphics preset preserve the kerb and the space beside the car. | Let the player hear traffic pass after stopping. Keep the walking destination visible through the transition out of the car. |
| Walking to the stall | Put detail at eye level. Check local place names and Hindi and English signage with a Patna reader. Frame the river from a spot reachable on foot. | Give the stall a distinct nearby sound and a visible marker so a muted player can find it. Keep footsteps, rain and traffic in proportion as the player approaches. |
| Walking at Junction | Use the station frontage, entrance and platform signs to establish direction. Check them from behind an eye-level crowd as well as from an empty forecourt. | Use approaching trains and the crowd to suggest activity. Signs should still guide a player using a muted phone. |

## Screen flow and controls

The current flow runs from the starting-place picker through loading to driving or walking. Esc or the touch pause button opens settings. The map and camera controls support exploration. The [control table](../README.md#playing) is the reference for existing bindings.

For the prototype, show the invitation after first movement. While approaching, show one destination cue. When parked, replace it with the existing exit control for the active input device. At the stall, offer the postcard and a clear return to play. Keep directions readable over both bright water and dark streets. Pair color with text or shape. Respect the player's camera-motion and volume preferences across transitions.

On a phone, reserve the left thumb for steering or walking and the right for pedals and looking. Place trip prompts clear of both regions. A player should be able to hold gas while steering, switch from gas to brake, then exit without touching a camera control. On keyboard, check that opening a prompt moves focus to its actions and closing it restores control. With a gamepad, check that accepting an invitation cannot also trigger a vehicle interaction.

## Review the route on devices

1. Start from each city spawn in a normal browser session. At Marine Drive, drive past the proposed turn and return. At Junction, find the entrance on foot. Record the first point where the destination disappears or its cue becomes ambiguous.
2. Repeat the same views at sunset, in monsoon weather, and on Low. Capture the approach, parked view and pedestrian eye line. Preserve road edges, landmark silhouettes and readable prompts when reducing distant detail.
3. On physical Android and iPhone hardware, try both orientations, two-thumb input, mute, reduced camera motion, map, pause, rotation with a pedal held, and background/resume. Verify the car responds only to fresh input after returning.
4. Record device, browser, viewport, preset, cache state and route. The proposed sustained-play target is 30 FPS over 20 minutes with 95% of active frame intervals under 40 ms. Compare the first and last five minutes and note visible stalls. The [research plan](player-research-and-launch.md) defines the startup and handling targets.

Use the [open-world design notes](open-world-design.md) for streaming and scenery changes and the [contributor checklist](../CHECKLIST.md) for reproducible work items.
