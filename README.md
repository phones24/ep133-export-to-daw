**This project is not affiliated with or officially authorized by Teenage Engineering**

# EP-133: Export To DAW

This tool allows you to export your EP-133/EP-1320/EP-40 project into a DAW (Digital Audio Workstation).

Try it out on https://ep133-to-daw.cc/

Check the project blog here: https://ko-fi.com/phones24

![EP-133 To Daw](./public/ep133-to-daw.png)

<p float="left">
  <img src="./public/ableton.jpg" width="33%"/>
  <img src="./public/bitwig.jpg" width="33%" />
  <img src="./public/reaper.jpg" width="33%" />
</p>

## Features

- Requires only browser with WebMIDI support
- Export projects directly from EP-133/EP-1320/EP-40 to:
  - Ableton Live 11+ (project with samples)
  - DAWproject (project + archived samples)
  - REAPER (project with samples)
  - MIDI (MIDI file + archived samples)
  - FastTracker 2 (XM module with embedded samples)
- Ableton Live:
  - Minimum version: 11.3.35
  - Supports all sampler features: envelope, trimming points, stretching, playback modes
  - Export as arrangements or session clips
  - Fader params
  - FX send/return
  - Track grouping: 4 groups, same as on the device
  - Any group can be exported as a Drum Rack track
  - Real audio of each group, recorded from the device over USB (EP-133 only, see [below](#real-group-audio))
- DAWproject (universal DAW format created by Bitwig):
  - Export as arrangements with clips
  - Includes archived samples
  - Track grouping: 4 groups, same as on the device
- REAPER
  - Export arrangements
  - Basic sampler instrument has added to each track
  - Includes samples
  - Support track grouping
- MIDI:
  - Includes archived samples
  - Any group can be exported as a Drum Rack track
- FastTracker 2:
  - Exports selected scenes as a strict XM 1.04 module
  - Embeds mono 16-bit instruments with trim, reverse, pitch, volume, pan, loops and envelopes
  - Supports up to 32 dynamically allocated tracker channels
- Offline mode: Drop a `.pak` or `.ppak` backup file to browse and export projects without connecting your device
- Works offline (Progressive Web App)


## Real group audio

Ableton projects can include the actual sound of the device: one audio track per group (A, B, C, D), with effects and fader automation, on top of the MIDI tracks. The MIDI tracks keep their notes and samplers but are muted.

The device only streams one stereo mix over USB, so the tool plays every scene once per group, with the other groups silenced, and records each pass in real time.

You need an EP-133 with OS 2.5 or newer, connected via USB, and a browser that is allowed to use the microphone (that is how it records USB audio).

1. Make a full backup with the EP Sample Tool.
2. Set MIDI clock to IN on the device: press SHIFT + ERASE, type 101, press ENTER.
3. Load the project, click Export and choose Ableton.
4. Tick "Record real audio of each group" and select an empty project slot for the temporary copy.
5. Click Export and don't touch the device until it's done.
6. Set MIDI clock back to off (SHIFT + ERASE, 100) if you don't need it.

Good to know:

- The selected slot is **temporarily overwritten**. Its content is downloaded as a `.tar` backup first and restored after recording. If restoring fails, the export dialog shows a "Restore slot" button.
- Each group is recorded on its own, so effects that react to the full mix, like the compressor, can sound slightly different.
- Arrangements loop like scenes do on the device. Effect tails are cut at the end of each scene, but the audio files contain 2 more seconds.


## Latest news

- [29/12/2026] ABLETON: Real audio of each group, recorded over USB (EP-133)
- [29/12/2026] Fixed downloading of long samples (more than ~166 KB)
- [18/05/2026] Fixed custom scenes name handling + pak/ppak loading
- [20/03/2026] Custom project name + "Export all samples" option
- [05/01/2026] Export individual scenes
- [27/12/2025] Load projects from backup
- [13/11/2025] EP-40 Riddim is partailly supported + themes
- [27/10/2025] ABLETON: support fader params (but without automation for now)
- [16/10/2025] Added REAPER's sampler (just envs, root note, volume)
- [13/10/2025] Added time signature support
- [10/10/2025] REAPER support
- [08/10/2025] Rewrote TE sysex library
- [26/09/2025] Group A merging added for DAWProject and MIDI transformers
- [23/09/2025] ABLETON: FX support! The return track will be added with attached effect and each track(or group) will be sending to this return track
- [19/09/2025] Added feedback functionality with ability to attach your project for research
- [17/09/2025] ABLETON: Export tracks from group A into Drum Rack (with choke group!)
- [16/09/2025] ABLETON: Added play modes support: KEY and ONE
- [16/09/2025] ABLETON: Added sample stretching (both BPM and BAR modes are supported)
- [12/09/2025] ABLETON: Added the ability to group tracks (4 groups, same as EP) + bugfixes
- [09/09/2025] ABLETON: Minumum supported version is now 11.3.35
- [09/09/2025] App is now working offline (PWA mode)
- [08/09/2025] Added Ableton 12 support + more note duration bugs are fixed
- [03/09/2025] Fixed several bugs, including issues with velocities and note durations
- [29/08/2025] Added MIDI export


## Motivation

If you’ve been producing with the EP-133 (or EP-1320), you already know the frustration: there’s no clear way to export your projects directly into a DAW.
The official EP Sample Tool only lets you manage samples and backups. That’s it.

Sure, you could record MIDI notes or capture audio track by track, but it’s slow, tedious, and not fun.

While exploring the backup files generated by EP Sample Tool, I discovered that the device exposes a structured internal filesystem. Projects, notes, settings,
and other device data are stored in files, while the backup process simply packages this filesystem into an archive.

This opened the possibility of accessing and interpreting the device data directly. Since Teenage Engineering does not publish
the implementation details or source code behind Sample Tool, I began reverse-engineering the file structures and studying
the application behavior. A significant amount of work went into analyzing file formats and reconstructing the underlying
logic (AI-assisted analysis proved particularly useful here).

Once these pieces were in place, the web application itself became relatively straightforward to build.


## Donation

If you find this project useful, please consider supporting its development with a donation!

You can find the donation button on the project website, in the top-right corner.
