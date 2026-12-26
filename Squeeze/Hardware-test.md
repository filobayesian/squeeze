# A blind pickup test for an SO-101

**Proposed four-week pilot.** Can we predict the effect of a different squeeze accurately enough to move more cartons intact than a simpler grip rule? A useful outcome either way is a measured account of what joint encoders can reveal about contact.

## Week 1 · Find out what the arm can measure

Connect one SO-101 follower to a Cyberwave twin. Capture timestamped local measurements, requested positions, the twin’s updates and synchronized side video. Compare sample intervals, missing readings, motor lag and repeatability under load. Use a separate calibrated force reference for scoring. Keep reference readings and video out of the model.

Repeat each reference condition from the same pose. Compare the variation within one condition with the change between conditions. If the differences disappear at the measured rate, adapt the probe timing and train on the measured sampling pattern before making claims about what transfers. If reliable force measurement is unavailable, report only position, slip, visible deformation and placement.

## Week 2 · Prepare the blind test

Build one reusable carton with three hidden mass settings, two contact sleeves and two replaceable wall inserts. Balance the total mass after changing the walls or sleeves. Measure friction and wall response separately. Confirm that the inserts give a detectable warning before permanent deformation. Use separate calibration objects to choose the fixed grip, fit the preset menu and decide the damage criterion and force tolerance. Freeze them before the blind test.

## Week 3 · Give every method the same task

Use 12 unseen combinations, three methods and three repeated trials per combination for **108 planned transfers**. Randomize method order within each block. Reset the position between trials, replace damaged inserts and count probe damage. Each method gets the same opportunity for a test lift. The fixed baseline ignores the measurements. The preset baseline uses the same probe and attempt decision rule as the continuous policy, then selects from eight positions. Log each trial, including failures, in Cyberwave.

* **Primary outcome** is the number of intact transfers per 36 assigned trials, counting refusals as zero. Report slips, dents, other failures and refusals separately. Compare the methods on each of the 12 configurations. Repeats measure consistency.
* **Success criterion** is more intact transfers than both simple baselines with no more dents than either. If there is a trade-off, report it directly.
* **Secondary outcome** is error on a pair of different force requests on matched, reset specimens, if calibrated force measurement is available. Set a meaningful tolerance from calibration before scoring. Compare the measured change against the model’s locked prediction. Report the number of eligible pairs and every refusal. Keep this experiment separate from the 108 transfers.

## Week 4 · Let someone else choose the carton

A reviewer chooses an unseen configuration. Show the model’s forecast for a looser and tighter grip before it moves. Execute its pick, then use a matched reset specimen to test the other command. Replay the prediction and observed outcome together in the twin. Physical repeats have different starting states, so show the variation across repetitions.

Release the fixture design, calibration notes, anonymized joint logs, failures, reader and scoring code. A second team should be able to run the same test and see where its arm differs.
