# Game design for Patna Simulation

Give the player a reason to pull over. Someone who knows Patna should recognize the Ganga Path approach from the driver's seat. Someone visiting for the first time should be able to spot an interesting place, park and discover something on foot.

## The playable game

Marine Drive starts the player behind the wheel of a Fortuner. Patna Junction starts them on foot in the forecourt. On the unified city map these are two entrances to the same place. Players can drive or walk between them in one session. Compact is a separate short drive available with `?map=compact`. The [project README](../README.md) describes the controls and map.

Free exploration is the core loop. Pick a landmark, find a route through traffic, stop, explore on foot, then choose the next destination. A bridge is interesting from the road because it orients the driver. The same bridge seen from the bank gives the walker a reason to leave the vehicle. Design stops that work at both speeds.

## Proposed first trip · Sunset Chai Run

Prototype one optional trip on the existing Marine Drive corridor. The invitation, parking objective and postcard below are proposed features. The first playable version needs one pull-off, one walkable path and one view of the river.

| Moment | Player action | Design and recovery |
|---|---|---|
| Invitation | Start driving, then accept “Chai by the river?” or keep exploring. | Offer it once after the player moves. Dismissing it leaves the road and map usable. |
| Approach | Find the stall and slow down. | Place its sign before the turn and show the same destination on the map. A player who drives past can return without a timer. |
| Park | Pull completely out of the traffic lane and stop. | Count parking when the vehicle is stationary inside the pull-off. Test the boundary from both directions and leave room for the door and pedestrian. |
| Walk | Exit the vehicle and approach the stall on foot. | Use the existing enter/exit action. Re-entering the car or walking away keeps the trip available. Complete it once when the player reaches the stall on foot after parking. |
| Reward | Frame a postcard overlooking the river, or continue exploring. | Offer a local preview first. Closing it returns control at the same spot. Treat sharing and a second trip as later experiments. |

Build the pull-off with simple shapes and an ordinary sign first. Drive it in both directions before commissioning stall art. Try a missed turn, a stop in the traffic lane, an exit on the far side of the vehicle, and a pause halfway through the walk. A successful route lets the player recover in the world.

## Deciding what to build next

Give ten first-time phone players one instruction, “Find the chai stall and park.” Record where each first brakes, misses the turn or needs help. The proposed target is eight unassisted parks. A driver who spots the stall but cannot stop points to braking, touch layout or pull-off geometry. A driver who never spots it points to sightlines or signage. Change one of those and repeat the same approach.

Once people can finish the trip, offer them a choice of free driving or a short Junction walk from the forecourt to the station entrance. Record voluntary choices before expanding the route list. The [player research](player-research-and-launch.md) explains the audience and proposed phone targets. The [experience design guide](experience-design.md) covers what players should see, hear and control along the way.
