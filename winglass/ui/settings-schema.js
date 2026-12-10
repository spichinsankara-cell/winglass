/* Winglass Settings: declarative schema. Every `path` below is a real key in defaults.json
   (scripts/check-settings.mjs verifies this, and that every default key has a control). */
window.SCHEMA = (() => {
  const on = (path) => (s) => !!W.get(path, s);
  const eq = (path, v) => (s) => W.get(path, s) === v;
  const ne = (path, v) => (s) => W.get(path, s) !== v;
  const and = (...f) => (s) => f.every((x) => x(s));

  const ANIM_PRESETS = {
    mac: { label: 'macOS', stiffness: 260, damping: 22, mass: 1, speed: 1, intensity: 1, openStyle: 'slide', bounceCount: 3, bounceHeight: 26 },
    fluid: { label: 'Fluid', stiffness: 190, damping: 20, mass: 1.1, speed: 1, intensity: 1.1, openStyle: 'liquid', bounceCount: 2, bounceHeight: 30 },
    snappy: { label: 'Snappy', stiffness: 380, damping: 28, mass: 0.9, speed: 1.2, intensity: 1, openStyle: 'scale', bounceCount: 2, bounceHeight: 22 },
    bouncy: { label: 'Bouncy', stiffness: 220, damping: 12, mass: 1, speed: 1, intensity: 1.2, openStyle: 'liquid', bounceCount: 4, bounceHeight: 34 },
    elastic: { label: 'Elastic', stiffness: 150, damping: 8, mass: 1, speed: 0.9, intensity: 1.3, openStyle: 'liquid', bounceCount: 5, bounceHeight: 38 },
    smooth: { label: 'Smooth', stiffness: 120, damping: 24, mass: 1.2, speed: 0.9, intensity: 0.9, openStyle: 'fade', bounceCount: 1, bounceHeight: 18 },
    minimal: { label: 'Minimal', stiffness: 420, damping: 40, mass: 1, speed: 1.3, intensity: 0.6, openStyle: 'fade', bounceCount: 1, bounceHeight: 12 },
  };
  const ACCENTS = ['#0a84ff', '#64d2ff', '#5e5ce6', '#bf5af2', '#ff375f', '#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#66d4cf', '#ac8e68', '#98989d'];
  const pct = (v) => Math.round(v * 100) + '%';

  const pages = [
    {
      id: 'general', title: 'General', icon: 'settings', sub: 'Turn Winglass on or off and choose how it behaves on your desktop.',
      sections: [
        { title: 'Winglass', rows: [
          { path: 'general.enabled', type: 'toggle', label: 'Enable Winglass', desc: 'Shows the dock, menu bar and overlays. Turning this off immediately brings back the normal Windows taskbar.', kw: 'on off disable' },
          { path: 'general.hideTaskbar', type: 'toggle', label: 'Hide the Windows taskbar', desc: 'The taskbar is only set to auto-hide while Winglass runs and is restored when you quit, crash or press the emergency shortcut.', dis: (s) => !W.get('general.enabled', s) },
          { path: 'general.reserveSpace', type: 'toggle', label: 'Reserve screen space for the dock', desc: 'Maximized windows stop above the dock instead of going underneath it (temporary work-area change, undone on exit).', dis: (s) => !W.get('general.enabled', s) },
          { path: 'general.monitors', type: 'seg', label: 'Show the dock on', options: [['all', 'All monitors'], ['primary', 'Primary only']], kw: 'multi monitor display screen' },
          { path: 'general.trayIcon', type: 'toggle', label: 'Show tray icon', desc: 'If you hide it, open Settings with Ctrl+Alt+S or by starting Winglass again.' },
          { path: 'general.openSettingsOnLaunch', type: 'toggle', label: 'Open Settings when Winglass starts' },
        ] },
        { title: 'Desktop profiles', rows: [
          { id: 'profiles', type: 'custom', comp: 'profiles', label: 'Profiles', kw: 'profile work gaming desktop switch' },
          { path: 'profiles.autoBatteryProfile', type: 'select', label: 'Switch profile on battery power', desc: 'Applies this profile while unplugged and goes back to your previous look when plugged in.', options: () => [['', 'Off'], ...Object.keys(W.get('profiles.items') || {}).map((n) => [n, n])] },
        ] },
        { title: 'Safety', rows: [
          { id: 'restore-note', type: 'custom', comp: 'restoreBox', label: 'Restore Original Windows' },
        ] },
      ],
    },
    {
      id: 'appearance', title: 'Appearance', icon: 'palette', sub: 'Light and dark mode, accent colour and the glass look.',
      sections: [
        { title: 'Themes & presets', rows: [{ id: 'themes', type: 'custom', comp: 'themes', label: 'Themes', kw: 'theme preset import export dock theme' }] },
        { title: 'Mode', rows: [
          { path: 'appearance.mode', type: 'seg', label: 'Colour mode', options: [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Auto']], kw: 'dark light theme night' },
          { path: 'appearance.autoSource', type: 'seg', label: 'Auto mode follows', options: [['schedule', 'Time of day'], ['system', 'Windows']], when: eq('appearance.mode', 'auto') },
          { path: 'appearance.lightFrom', type: 'time', label: 'Light mode starts at', when: and(eq('appearance.mode', 'auto'), eq('appearance.autoSource', 'schedule')) },
          { path: 'appearance.darkFrom', type: 'time', label: 'Dark mode starts at', when: and(eq('appearance.mode', 'auto'), eq('appearance.autoSource', 'schedule')) },
          { path: 'appearance.syncWindowsTheme', type: 'toggle', label: 'Also switch the Windows theme', desc: 'Changes the Windows apps and system light/dark setting together with Winglass. The original value is saved and restored on exit.' },
        ] },
        { title: 'Colour', rows: [
          { path: 'appearance.accent', type: 'color', label: 'Accent colour', swatches: ACCENTS, kw: 'color highlight' },
        ] },
        { title: 'Glass', rows: [
          { path: 'appearance.glass', type: 'select', label: 'Glass style', options: [['liquid', 'Liquid glass'], ['frosted', 'Frosted'], ['dark', 'Dark glass'], ['light', 'Light glass'], ['clear', 'Clear / transparent']], kw: 'transparent translucent blur' },
          { path: 'appearance.glassOpacity', type: 'range', label: 'Glass tint strength', min: 0.05, max: 0.9, step: 0.01, fmt: pct },
          { path: 'appearance.glassShine', type: 'range', label: 'Highlight / shine', desc: 'The specular light on glass surfaces.', min: 0, max: 1, step: 0.01, fmt: pct },
          { path: 'appearance.borderGlow', type: 'toggle', label: 'Glowing glass edges' },
          { path: 'appearance.shadow', type: 'range', label: 'Shadow', min: 0, max: 1, step: 0.01, fmt: pct },
          { path: 'appearance.reduceTransparency', type: 'toggle', label: 'Reduce transparency', desc: 'Uses nearly opaque surfaces for better contrast.' },
        ] },
        { title: 'Shape & text', rows: [
          { path: 'appearance.cornerStyle', type: 'seg', label: 'Corners', options: [['rounded', 'Rounded'], ['square', 'Square']] },
          { path: 'appearance.cornerRadius', type: 'range', label: 'Corner radius', min: 4, max: 40, step: 1, unit: ' px', when: eq('appearance.cornerStyle', 'rounded') },
          { path: 'appearance.font', type: 'select', label: 'Font', options: [['system', 'System (Segoe UI Variable)'], ['humanist', 'Humanist'], ['serif', 'Serif'], ['mono', 'Monospace']] },
        ] },
      ],
    },
    {
      id: 'dock', title: 'Dock', icon: 'dock', sub: 'Size, position, behaviour and the apps pinned to your dock.',
      sections: [
        { title: 'Layout', rows: [
          { path: 'dock.style', type: 'seg', label: 'Style', options: [['floating', 'Floating'], ['bar', 'Full-width bar']] },
          { path: 'dock.position', type: 'seg', label: 'Position', options: [['bottom', 'Bottom'], ['top', 'Top'], ['left', 'Left'], ['right', 'Right']], kw: 'edge side' },
          { path: 'dock.scale', type: 'range', label: 'Dock size', desc: 'Scales the whole dock.', min: 60, max: 160, step: 1, unit: '%' },
          { path: 'dock.iconSize', type: 'range', label: 'Icon size', min: 32, max: 96, step: 1, unit: ' px' },
          { path: 'dock.spacing', type: 'range', label: 'Icon spacing', min: 0, max: 28, step: 1, unit: ' px' },
          { path: 'dock.padding', type: 'range', label: 'Inner padding', min: 0, max: 28, step: 1, unit: ' px' },
          { path: 'dock.margin', type: 'range', label: 'Distance from screen edge', min: 0, max: 48, step: 1, unit: ' px' },
        ] },
        { title: 'Behaviour', rows: [
          { path: 'dock.autoHide', type: 'select', label: 'Auto-hide', options: [['off', 'Never hide'], ['smart', 'Hide when a window covers it'], ['always', 'Always hide until hovered']] },
          { path: 'dock.autoHideDelay', type: 'range', label: 'Hide delay', min: 0, max: 2000, step: 50, unit: ' ms', when: ne('dock.autoHide', 'off') },
          { path: 'dock.clickToMinimize', type: 'toggle', label: 'Click a running app to minimize it' },
          { path: 'dock.lock', type: 'toggle', label: 'Lock dock', desc: 'Prevents dragging, reordering, pinning and removing items.' },
          { path: 'dock.showRecycleBin', type: 'toggle', label: 'Show Recycle Bin' },
          { path: 'dock.showSeparator', type: 'toggle', label: 'Show separator lines' },
        ] },
        { title: 'Magnification', rows: [
          { path: 'dock.magnification', type: 'toggle', label: 'Magnify icons under the pointer' },
          { path: 'dock.magnifyScale', type: 'range', label: 'Magnification', min: 1, max: 2.6, step: 0.05, fmt: (v) => v.toFixed(2) + '×', when: on('dock.magnification') },
          { path: 'dock.magnifyRadius', type: 'range', label: 'Magnification reach', min: 60, max: 320, step: 5, unit: ' px', when: on('dock.magnification') },
        ] },
        { title: 'Running apps & labels', rows: [
          { path: 'dock.showRunning', type: 'toggle', label: 'Show running indicators' },
          { path: 'dock.showRunningNotPinned', type: 'toggle', label: 'Show running apps that are not pinned' },
          { path: 'dock.indicatorStyle', type: 'select', label: 'Indicator style', options: [['dot', 'Dot'], ['bar', 'Bar'], ['glow', 'Glowing dot'], ['none', 'None']], when: on('dock.showRunning') },
          { path: 'dock.showBadges', type: 'toggle', label: 'Show notification badges', desc: 'Unread counts shown in window titles, e.g. "(3) Inbox", appear as a badge on the icon.' },
          { path: 'dock.showLabels', type: 'toggle', label: 'Show app names on hover' },
          { path: 'dock.showPreviews', type: 'toggle', label: 'Show window previews on hover' },
          { path: 'dock.previewDelay', type: 'range', label: 'Preview delay', min: 0, max: 1500, step: 50, unit: ' ms', when: on('dock.showPreviews') },
        ] },
        { title: 'Background', rows: [
          { path: 'dock.background', type: 'select', label: 'Dock background', options: [['glass', 'Glass'], ['solid', 'Solid colour'], ['image', 'Image'], ['transparent', 'Transparent']] },
          { path: 'dock.backgroundColor', type: 'color', label: 'Colour', when: eq('dock.background', 'solid') },
          { path: 'dock.backgroundImage', type: 'file', mode: 'image', label: 'Image', when: eq('dock.background', 'image') },
          { path: 'dock.backgroundImageOpacity', type: 'range', label: 'Image opacity', min: 0.1, max: 1, step: 0.01, fmt: pct, when: eq('dock.background', 'image') },
        ] },
        { title: 'Pinned apps', rows: [{ id: 'pinned', type: 'custom', comp: 'pinned', label: 'Pinned apps', kw: 'apps pin add remove reorder' }] },
      ],
    },
    {
      id: 'animations', title: 'Animations', icon: 'sparkles', sub: 'Spring physics that make the dock feel alive. Everything here is live.',
      sections: [
        { title: 'Feel', rows: [
          { path: 'animations.enabled', type: 'toggle', label: 'Enable animations', desc: 'When off, everything changes instantly.' },
          { id: 'animEditor', type: 'custom', comp: 'animEditor', label: 'Animation editor', kw: 'spring preset elastic bounce liquid custom editor' },
          { path: 'animations.speed', type: 'range', label: 'Speed', min: 0.4, max: 2.5, step: 0.05, fmt: (v) => v.toFixed(2) + '×' },
          { path: 'animations.intensity', type: 'range', label: 'Intensity', desc: 'Scales magnification, bounce, rotation and floating.', min: 0, max: 2, step: 0.05, fmt: pct },
          { path: 'animations.stiffness', type: 'range', label: 'Spring stiffness', min: 60, max: 600, step: 5 },
          { path: 'animations.damping', type: 'range', label: 'Spring damping', min: 4, max: 60, step: 1 },
          { path: 'animations.mass', type: 'range', label: 'Spring mass', min: 0.4, max: 2.5, step: 0.05, fmt: (v) => v.toFixed(2) },
        ].map((r) => ({ ...r, dis: r.path && r.path !== 'animations.enabled' ? (s) => !W.get('animations.enabled', s) : undefined })) },
        { title: 'Dock effects', rows: [
          { path: 'animations.glideHighlight', type: 'toggle', label: 'Gliding highlight', desc: 'A glass highlight slides between icons as you move the pointer.' },
          { path: 'animations.openStyle', type: 'select', label: 'Show / hide transition', options: [['liquid', 'Liquid'], ['slide', 'Slide'], ['scale', 'Scale'], ['fade', 'Fade'], ['none', 'None']] },
          { path: 'animations.bounceOnLaunch', type: 'toggle', label: 'Bounce when an app launches' },
          { path: 'animations.bounceCount', type: 'range', label: 'Bounces', min: 1, max: 8, step: 1, when: on('animations.bounceOnLaunch') },
          { path: 'animations.bounceHeight', type: 'range', label: 'Bounce height', min: 8, max: 60, step: 1, unit: ' px', when: on('animations.bounceOnLaunch') },
          { path: 'animations.floatIdle', type: 'toggle', label: 'Floating dock', desc: 'The dock gently floats up and down. Paused on battery when "pause on battery" is set in Performance.' },
          { path: 'animations.floatAmount', type: 'range', label: 'Float distance', min: 0, max: 8, step: 0.5, unit: ' px', when: on('animations.floatIdle') },
          { path: 'animations.hoverRotate', type: 'range', label: 'Tilt icons under the pointer', min: 0, max: 20, step: 1, unit: '°' },
          { path: 'animations.pageTransitions', type: 'toggle', label: 'Animate Settings pages' },
        ] },
      ],
    },
    {
      id: 'widgets', title: 'Widgets', icon: 'widgets', sub: 'Glass widgets that live on your desktop.',
      sections: [
        { title: 'Widget layer', rows: [
          { path: 'widgets.enabled', type: 'toggle', label: 'Show widgets' },
          { path: 'widgets.onTop', type: 'toggle', label: 'Keep widgets above other windows', desc: 'Normally widgets stay on the desktop, below your windows.' },
          { path: 'widgets.opacity', type: 'range', label: 'Widget opacity', min: 0.2, max: 1, step: 0.01, fmt: pct },
          { path: 'widgets.snap', type: 'toggle', label: 'Snap to grid while editing' },
          { path: 'widgets.gridSize', type: 'range', label: 'Grid size', min: 8, max: 60, step: 2, unit: ' px', when: on('widgets.snap') },
        ] },
        { title: 'Clock & weather', rows: [
          { path: 'widgets.clock24h', type: 'toggle', label: '24-hour clock', desc: 'Used by clock widgets that follow the widget setting.' },
          { path: 'widgets.temperatureUnit', type: 'seg', label: 'Temperature', options: [['c', '°C'], ['f', '°F']] },
          { id: 'weatherLoc', type: 'custom', comp: 'weatherLoc', label: 'Weather location', kw: 'city location weather' },
        ] },
        { title: 'Your widgets', rows: [{ id: 'widgetsManager', type: 'custom', comp: 'widgetsManager', label: 'Widgets', kw: 'add remove resize move clock calendar cpu gpu ram battery notes todo' }] },
      ],
    },
    {
      id: 'wallpapers', title: 'Wallpapers', icon: 'image', sub: 'Static or live wallpapers. Your original wallpaper is saved and restored.',
      sections: [
        { title: 'Wallpaper', rows: [
          { path: 'wallpapers.mode', type: 'select', label: 'Wallpaper mode', options: [['system', 'Keep my current wallpaper'], ['image', 'Static image'], ['live', 'Live / animated wallpaper']] },
          { path: 'wallpapers.image', type: 'file', mode: 'image', label: 'Image', when: eq('wallpapers.mode', 'image') },
          { id: 'wpPreview', type: 'custom', comp: 'wpPreview', label: 'Preview', when: eq('wallpapers.mode', 'image') },
          { path: 'wallpapers.slideshow.enabled', type: 'toggle', label: 'Slideshow', desc: 'Rotates through the images in a folder.', when: eq('wallpapers.mode', 'image') },
          { path: 'wallpapers.slideshow.folder', type: 'file', mode: 'folder', label: 'Slideshow folder', when: and(eq('wallpapers.mode', 'image'), on('wallpapers.slideshow.enabled')) },
          { path: 'wallpapers.slideshow.everyMin', type: 'range', label: 'Change every', min: 1, max: 240, step: 1, unit: ' min', when: and(eq('wallpapers.mode', 'image'), on('wallpapers.slideshow.enabled')) },
        ] },
        { title: 'Live wallpaper', rows: [
          { path: 'wallpapers.live.kind', type: 'select', label: 'Source', options: [['builtin', 'Built-in animation'], ['file', 'Video, GIF or image file'], ['web', 'Web page']], when: eq('wallpapers.mode', 'live') },
          { path: 'wallpapers.live.builtin', type: 'select', label: 'Animation', options: [['aurora', 'Aurora'], ['gradient', 'Flowing gradient'], ['waves', 'Waves'], ['particles', 'Particles'], ['stars', 'Starfield']], when: and(eq('wallpapers.mode', 'live'), eq('wallpapers.live.kind', 'builtin')) },
          { path: 'wallpapers.live.path', type: 'file', mode: 'media', label: 'File', desc: 'MP4 / WebM video, animated GIF or any image.', when: and(eq('wallpapers.mode', 'live'), eq('wallpapers.live.kind', 'file')) },
          { path: 'wallpapers.live.fit', type: 'select', label: 'Fit', options: [['cover', 'Fill (crop)'], ['contain', 'Fit inside'], ['fill', 'Stretch']], when: and(eq('wallpapers.mode', 'live'), eq('wallpapers.live.kind', 'file')) },
          { path: 'wallpapers.live.muted', type: 'toggle', label: 'Mute video', when: and(eq('wallpapers.mode', 'live'), eq('wallpapers.live.kind', 'file')) },
          { path: 'wallpapers.live.url', type: 'text', label: 'Web address', placeholder: 'https://…', when: and(eq('wallpapers.mode', 'live'), eq('wallpapers.live.kind', 'web')) },
          { path: 'wallpapers.pauseOnBattery', type: 'toggle', label: 'Pause on battery power', when: eq('wallpapers.mode', 'live') },
          { path: 'wallpapers.pauseWhenCovered', type: 'toggle', label: 'Pause when a window covers the desktop', desc: 'Saves CPU/GPU while the wallpaper is not visible.', when: eq('wallpapers.mode', 'live') },
        ] },
      ],
    },
    {
      id: 'icons', title: 'Icons', icon: 'shapes', sub: 'Icon packs, plates and custom icons for individual apps.',
      sections: [
        { title: 'Icon style', rows: [
          { path: 'icons.pack', type: 'select', label: 'Icon pack', options: [['system', 'App icons (as-is)'], ['squircle', 'Squircle plates'], ['glass-tile', 'Glass tiles'], ['mono', 'Monochrome'], ['outline', 'Outline']] },
          { path: 'icons.plate', type: 'toggle', label: 'Light plate behind icons', when: eq('icons.pack', 'system') },
          { path: 'icons.plateColor', type: 'color', label: 'Plate colour', when: (s) => W.get('icons.plate', s) && W.get('icons.pack', s) === 'system' || W.get('icons.pack', s) === 'squircle' },
          { path: 'icons.iconPadding', type: 'range', label: 'Icon padding', min: 0, max: 16, step: 1, unit: ' px' },
          { path: 'icons.tintAccent', type: 'toggle', label: 'Tint icons with the accent colour' },
          { path: 'icons.grayscaleInactive', type: 'toggle', label: 'Grey out apps that are not running' },
        ] },
        { title: 'Custom icons', rows: [
          { path: 'icons.customFolder', type: 'file', mode: 'folder', label: 'Icon folder', desc: 'Put PNG, ICO or SVG files named after the app (e.g. chrome.png) in this folder and Winglass uses them.' },
          { id: 'iconOverrides', type: 'custom', comp: 'iconOverrides', label: 'Per-app icons', kw: 'override replace icon' },
        ] },
      ],
    },
    {
      id: 'cursor', title: 'Cursor', icon: 'cursor', sub: 'System-wide cursor styles. The original cursors are restored when Winglass exits.',
      sections: [
        { title: 'Cursor', rows: [
          { path: 'cursor.enabled', type: 'toggle', label: 'Use Winglass cursors', desc: 'Replaces the arrow, text, hand, cross and busy cursors for this Windows session. Restored on quit, crash and with "Restore Original Windows".' },
          { id: 'cursorPick', type: 'custom', comp: 'cursorPick', label: 'Style', kw: 'pointer mouse arrow' },
          { path: 'cursor.size', type: 'range', label: 'Size', min: 24, max: 64, step: 4, unit: ' px', dis: (s) => !W.get('cursor.enabled', s) },
          { path: 'cursor.accentColor', type: 'color', label: 'Accent colour', desc: 'Used by the "Accent" cursor style.', when: eq('cursor.style', 'accent'), dis: (s) => !W.get('cursor.enabled', s) },
        ] },
      ],
    },
    {
      id: 'cc', title: 'Control Center', icon: 'sliders', sub: 'Control Center, menu bar and Dynamic Island.',
      sections: [
        { title: 'Control Center', rows: [
          { path: 'controlCenter.enabled', type: 'toggle', label: 'Enable Control Center' },
          { path: 'controlCenter.closeOnBlur', type: 'toggle', label: 'Close when clicking elsewhere' },
          { path: 'controlCenter.showWifi', type: 'toggle', label: 'Wi-Fi' },
          { path: 'controlCenter.showBluetooth', type: 'toggle', label: 'Bluetooth' },
          { path: 'controlCenter.showFocus', type: 'toggle', label: 'Focus' },
          { path: 'controlCenter.showAppearance', type: 'toggle', label: 'Light / dark appearance' },
          { path: 'controlCenter.showVolume', type: 'toggle', label: 'Volume' },
          { path: 'controlCenter.showBrightness', type: 'toggle', label: 'Brightness', desc: 'Only works on displays that allow software control (most laptops).' },
          { path: 'controlCenter.showBattery', type: 'toggle', label: 'Battery' },
          { path: 'controlCenter.showQuickLinks', type: 'toggle', label: 'Quick settings links' },
          { path: 'controlCenter.showWinglassToggles', type: 'toggle', label: 'Winglass quick toggles', desc: 'Gaming mode, hide dock, widgets, toasts, animations.' },
        ].map((r) => ({ ...r, dis: r.path === 'controlCenter.enabled' ? undefined : (s) => !W.get('controlCenter.enabled', s) })) },
        { title: 'Menu bar', rows: [
          { path: 'topbar.enabled', type: 'toggle', label: 'Show menu bar' },
          { path: 'topbar.height', type: 'range', label: 'Height', min: 22, max: 44, step: 1, unit: ' px', when: on('topbar.enabled') },
          { path: 'topbar.transparent', type: 'toggle', label: 'Transparent menu bar', when: on('topbar.enabled') },
          { path: 'topbar.autoHide', type: 'toggle', label: 'Auto-hide menu bar', desc: 'Slides away; move the pointer to the top edge to bring it back.', when: on('topbar.enabled') },
          { path: 'topbar.showAppName', type: 'toggle', label: 'Show active app and Window menu', when: on('topbar.enabled') },
          { path: 'topbar.showWifi', type: 'toggle', label: 'Wi-Fi icon', when: on('topbar.enabled') },
          { path: 'topbar.showVolume', type: 'toggle', label: 'Volume icon', when: on('topbar.enabled') },
          { path: 'topbar.showBattery', type: 'toggle', label: 'Battery', desc: 'Only shown on devices with a battery.', when: on('topbar.enabled') },
          { path: 'topbar.showClock', type: 'toggle', label: 'Clock', when: on('topbar.enabled') },
          { path: 'topbar.clock24h', type: 'toggle', label: '24-hour clock', when: and(on('topbar.enabled'), on('topbar.showClock')) },
          { path: 'topbar.showDate', type: 'toggle', label: 'Show date', when: and(on('topbar.enabled'), on('topbar.showClock')) },
          { path: 'topbar.showControlCenter', type: 'toggle', label: 'Control Center button', when: on('topbar.enabled') },
        ] },
        { title: 'Dynamic Island', rows: [
          { path: 'topbar.island.enabled', type: 'toggle', label: 'Enable Dynamic Island', desc: 'A pill at the top of the screen for music, charging, focus and notifications.' },
          { path: 'topbar.island.showNowPlaying', type: 'toggle', label: 'Now playing', when: on('topbar.island.enabled') },
          { path: 'topbar.island.expandOnHover', type: 'toggle', label: 'Expand on hover', when: and(on('topbar.island.enabled'), on('topbar.island.showNowPlaying')) },
          { path: 'topbar.island.showCharging', type: 'toggle', label: 'Charging / battery changes', when: on('topbar.island.enabled') },
          { path: 'topbar.island.showFocus', type: 'toggle', label: 'Focus changes', when: on('topbar.island.enabled') },
          { path: 'topbar.island.showToasts', type: 'toggle', label: 'Notifications', when: on('topbar.island.enabled') },
        ] },
      ],
    },
    {
      id: 'shortcuts', title: 'Keyboard Shortcuts', icon: 'keyboard', sub: 'Global shortcuts. Click a shortcut, then press the new keys.',
      sections: [{ title: 'Shortcuts', rows: [{ id: 'shortcuts', type: 'custom', comp: 'shortcuts', label: 'Shortcuts', kw: 'hotkey keys keyboard emergency restore' }] }],
    },
    {
      id: 'performance', title: 'Performance', icon: 'gauge', sub: 'Keep Winglass light, and stay out of the way while you game.',
      sections: [
        { title: 'Rendering', rows: [
          { path: 'performance.fps', type: 'select', num: true, label: 'Animation frame rate', options: [[30, '30 fps'], [60, '60 fps'], [120, '120 fps']] },
          { path: 'performance.lowPower', type: 'toggle', label: 'Low-power mode', desc: 'Caps animations at 30 fps and slows live widgets.' },
          { path: 'performance.pauseOnBattery', type: 'toggle', label: 'Reduce animation on battery' },
          { path: 'performance.statsIntervalMs', type: 'select', num: true, label: 'Widget refresh interval', options: [[500, '0.5 s'], [1000, '1 s'], [1500, '1.5 s'], [3000, '3 s'], [5000, '5 s']] },
          { path: 'performance.disableBlur', type: 'toggle', label: 'Disable blur effects' },
          { path: 'performance.disableShadows', type: 'toggle', label: 'Disable shadows' },
        ] },
        { title: 'Winglass resource use', rows: [{ id: 'perfMeter', type: 'custom', comp: 'perfMeter', label: 'Live usage' }] },
        { title: 'Gaming mode', rows: [
          { path: 'gaming.enabled', type: 'toggle', label: 'Enable gaming mode', desc: 'Hides Winglass automatically while a game or other full-screen app is in front.' },
          { path: 'gaming.detectFullscreen', type: 'toggle', label: 'Detect full-screen apps automatically' },
          { path: 'gaming.apps', type: 'chips', label: 'Always use gaming mode for', desc: 'Program names, e.g. eldenring.exe', placeholder: 'game.exe' },
          { path: 'gaming.hideDock', type: 'toggle', label: 'Hide the dock' },
          { path: 'gaming.hideTopbar', type: 'toggle', label: 'Hide the menu bar and island' },
          { path: 'gaming.hideWidgets', type: 'toggle', label: 'Hide widgets' },
          { path: 'gaming.pauseWallpaper', type: 'toggle', label: 'Pause live wallpaper' },
          { id: 'gameNow', type: 'button', label: 'Gaming mode right now', desc: 'Turns it on or off manually.', btn: 'Toggle', run: () => W.invoke('run_action', { action: 'toggleGameMode' }) },
        ].map((r) => ({ ...r, dis: r.path === 'gaming.enabled' || r.id === 'gameNow' ? undefined : (s) => !W.get('gaming.enabled', s) })) },
      ],
    },
    {
      id: 'startup', title: 'Startup', icon: 'power', sub: 'Launch at sign-in and crash recovery.',
      sections: [
        { title: 'Startup', rows: [
          { path: 'startup.launchAtLogin', type: 'toggle', label: 'Start Winglass when I sign in', desc: 'Adds a per-user entry; no administrator rights needed.' },
          { path: 'startup.delaySec', type: 'range', label: 'Start delay', min: 0, max: 60, step: 1, unit: ' s' },
        ] },
        { title: 'Crash recovery', rows: [
          { path: 'startup.autoRestart', type: 'toggle', label: 'Restart automatically after a crash', desc: 'The guard process always restores your Windows taskbar first.' },
          { path: 'startup.safeModeAfterCrashes', type: 'range', label: 'Safe mode after repeated crashes', desc: 'After this many crashes in 10 minutes Winglass starts disabled so you can fix things.', min: 1, max: 10, step: 1 },
          { id: 'startupInfo', type: 'custom', comp: 'startupInfo', label: 'Status' },
        ] },
      ],
    },
    {
      id: 'notifications', title: 'Notifications', icon: 'bell', sub: 'Toasts, battery alerts and Focus.',
      sections: [
        { title: 'Toasts', rows: [
          { path: 'notifications.toasts', type: 'toggle', label: 'Show Winglass notifications' },
          { path: 'notifications.toastSeconds', type: 'range', label: 'Display time', min: 2, max: 15, step: 1, unit: ' s', when: on('notifications.toasts') },
          { id: 'testToast', type: 'button', label: 'Send a test notification', btn: 'Test', run: () => W.invoke('test_toast', { title: 'Winglass', body: 'Notifications are working.' }) },
        ] },
        { title: 'Battery', rows: [
          { path: 'notifications.lowBattery', type: 'toggle', label: 'Warn when the battery is low' },
          { path: 'notifications.lowBatteryLevel', type: 'range', label: 'Warn at', min: 5, max: 50, step: 1, unit: '%', when: on('notifications.lowBattery') },
        ] },
        { title: 'Focus', rows: [
          { path: 'notifications.focus', type: 'toggle', label: 'Focus (do not disturb)', desc: 'Silences Winglass notifications and badges.' },
          { path: 'notifications.dndSchedule', type: 'toggle', label: 'Focus on a schedule' },
          { path: 'notifications.dndFrom', type: 'time', label: 'From', when: on('notifications.dndSchedule') },
          { path: 'notifications.dndTo', type: 'time', label: 'Until', when: on('notifications.dndSchedule') },
        ] },
      ],
    },
    {
      id: 'privacy', title: 'Privacy', icon: 'shield', sub: 'Winglass never uploads anything. These options limit what it shows and fetches.',
      sections: [{ title: 'Privacy', rows: [
        { path: 'privacy.hideTitles', type: 'toggle', label: 'Hide window titles', desc: 'Window names are hidden in previews, tooltips and the Window menu.' },
        { path: 'privacy.disablePreviews', type: 'toggle', label: 'Disable window previews' },
        { path: 'privacy.offline', type: 'toggle', label: 'Offline mode', desc: 'No internet requests at all: weather, web widgets, web wallpaper and update checks are turned off.' },
        { path: 'privacy.hiddenApps', type: 'chips', label: 'Hide these apps from the dock', desc: 'Program names, e.g. discord.exe', placeholder: 'app.exe' },
      ] }],
    },
    {
      id: 'backup', title: 'Backup & Restore', icon: 'archive', sub: 'Export, import and reset your settings.',
      sections: [{ title: 'Backup', rows: [{ id: 'backup', type: 'custom', comp: 'backup', label: 'Backup', kw: 'export import reset theme' }] }],
    },
    {
      id: 'updates', title: 'Updates', icon: 'refresh', sub: 'Winglass checks GitHub releases only when you ask it to, or if you turn this on.',
      sections: [{ title: 'Updates', rows: [
        { path: 'updates.repo', type: 'text', label: 'GitHub repository', placeholder: 'owner/winglass', desc: 'Where releases are published.' },
        { path: 'updates.checkOnStart', type: 'toggle', label: 'Check for updates at startup', desc: 'Needs a repository above and is disabled in offline mode.' },
        { id: 'updates', type: 'custom', comp: 'updates', label: 'Check now' },
      ] }],
    },
    {
      id: 'about', title: 'About', icon: 'info', sub: 'Version, files and emergency options.',
      sections: [{ title: 'Winglass', rows: [{ id: 'about', type: 'custom', comp: 'about', label: 'About' }] }],
    },
  ];
  return { pages, ANIM_PRESETS, ACCENTS };
})();
