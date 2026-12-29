# Battery Watch

Battery Watch lists the battery-powered devices of your Gladys whose level is
under a threshold you choose. A dashboard widget shows them grouped by
severity or by room, scene triggers tell you when a battery gets low, and a
scene action returns the list so a scene can announce it out loud or send it
in a message.

Requires Gladys 5.1 or newer.

## Configuration

1. An external integration cannot read the devices of other integrations by
   itself, so Battery Watch needs a local Gladys API key. Open the
   **Configuration** tab and fill in **Gladys address** if needed (for example
   `http://192.168.1.10`, never `localhost`: the integration runs in its own
   container). Left empty, the integration tries the address it reaches Gladys
   with.
2. Click **Link Gladys**, enter your Gladys e-mail and password. They are used
   once to create the API key and are never stored. If two-factor
   authentication is enabled, create an API key by hand and paste it in
   **Gladys API key**.
3. Set the **low battery threshold** (20 % by default), the **critical
   threshold** (10 %) and the **recovery margin** (5 points: a device is only
   back to normal above threshold + margin).
4. Click **Check the batteries now**: the message tells how many battery
   devices were found.

The first read only records the current situation: no notification is sent for
batteries that are already low. Changing the address, the key or a threshold
records a new situation the same way.

## Silent devices

A dead battery does not warn: Gladys keeps the last level received, sometimes
100 %. A device that sends nothing (on any feature) for the **silence delay**
(48 h by default) is therefore reported as silent.

- **Delay per device**: `Remote=0; Smoke detector=26`. Use 0 for buttons and
  remotes that only transmit when used.
- Smoke, CO and leak sensors are watched even without a battery feature in
  Gladys.
- Values replayed all at once (Zigbee2mqtt restart) are ignored.
- After more than 12 h without the integration running, the delay starts over.
- Create a scene with the **Device silent** trigger to be warned. This does not
  replace the monthly test of a smoke detector.

## Widget

Add **Low batteries** to a dashboard. In its settings, choose how to group:
by **severity** (critical / low), by **room**, or no grouping (lowest first).

## Scene triggers

- **Low battery**: a device fell below the low threshold.
- **Critical battery**: a device fell below the critical threshold. A device
  that drops straight to critical fires both triggers: use the one you need.
- **Battery recovered**: a device is back above threshold + margin.

Each trigger can be limited to one room. Variables:
`{{triggerEvent.data.device}}`, `room`, `level`, `count`, `list`, `names`
(and `severity` for the low battery trigger).

## Scene action

**List low batteries** returns `count`, `has_low`, `list` ("Door 8 %, Hall
12 %") and `names`, for the next actions of the scene (announce, message). It
can be limited to one room or to critical devices. It uses the last read of
the integration (every 10 minutes by default).

Tip: schedule a scene every morning, add **List low batteries**, then a
condition on `has_low`, then your announcement.

## Limits

- Devices whose battery level is unknown (never reported) are ignored until
  they report one.
- Devices that only report a "battery low" flag have no level: they are listed
  as low without a percentage.
