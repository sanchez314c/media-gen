'use strict';

// ════════════════════════════════════════════════════════════════════
// MEDIA GEN — Renderer (UI Logic)
// ════════════════════════════════════════════════════════════════════

const api = window.electronAPI;

// ── STATE ──

let nextSegmentId = 2;

const state = {
    activeView: 'generate',
    segments: [
        { id: 1, prompt: '', providerId: 'veo-3.1', aspectRatio: '9:16', status: 'idle', progress: 0, videoPath: null, thumbnailPath: null, duration: null, error: null },
    ],
    baseStylePrompt: '',
    firstFramePath: null,
    useLastFrameCarry: true,
    outputDir: '',
    isGenerating: false,
    currentSegmentIndex: -1,
    playingSegmentIndex: -1,
    completedSegments: [],
    finalVideoPath: null,
    providers: [],
    settings: {},
    projects: [],
    ffmpegAvailable: false,
};

// ── DOM REFERENCES ──

const dom = {};

function cacheDom() {
    dom.segmentTimeline = document.getElementById('segment-timeline');
    dom.segmentList = document.getElementById('segment-list');
    dom.inputBaseStyle = document.getElementById('input-base-style');
    dom.btnAddSegment = document.getElementById('btn-add-segment');
    dom.btnGenerateAll = document.getElementById('btn-generate-all');
    dom.btnCancel = document.getElementById('btn-cancel');
    dom.uploadZone = document.getElementById('upload-zone');
    dom.uploadIcon = document.getElementById('upload-icon');
    dom.uploadText = document.getElementById('upload-text');
    dom.uploadSubtext = document.getElementById('upload-subtext');
    dom.chkCarryFrame = document.getElementById('chk-carry-frame');
    dom.outputDirDisplay = document.getElementById('output-dir-display');
    dom.btnSelectOutput = document.getElementById('btn-select-output');
    dom.videoPlayer = document.getElementById('video-player');
    dom.videoContainer = document.getElementById('video-container');
    dom.videoPlaceholder = document.getElementById('video-placeholder');
    dom.btnPrevSegment = document.getElementById('btn-prev-segment');
    dom.btnNextSegment = document.getElementById('btn-next-segment');
    dom.segmentIndicator = document.getElementById('segment-indicator');
    dom.btnStitch = document.getElementById('btn-stitch');
    dom.btnOpenFolder = document.getElementById('btn-open-folder');
    dom.statusDot = document.getElementById('status-dot');
    dom.statusText = document.getElementById('status-text');
    dom.toastContainer = document.getElementById('toast-container');
    dom.projectsContainer = document.getElementById('projects-container');
    dom.btnSaveProject = document.getElementById('btn-save-project');

    // Settings view
    dom.settingsGeminiKey = document.getElementById('settings-gemini-key');
    dom.settingsXaiKey = document.getElementById('settings-xai-key');
    dom.settingsDefaultProvider = document.getElementById('settings-default-provider');
    dom.settingsDefaultRatio = document.getElementById('settings-default-ratio');
    dom.settingsOutputDir = document.getElementById('settings-output-dir');
    dom.btnSettingsOutputDir = document.getElementById('btn-settings-output-dir');
    dom.btnSaveSettings = document.getElementById('btn-save-settings');

    // Modals
    dom.modalAbout = document.getElementById('modal-about');
    dom.modalSettings = document.getElementById('modal-settings');
    dom.btnAboutOpen = document.getElementById('btn-about-open');
    dom.btnAboutClose = document.getElementById('btn-about-close');
    dom.btnSettingsOpen = document.getElementById('btn-settings-open');
    dom.btnModalSettingsClose = document.getElementById('btn-modal-settings-close');
    dom.btnModalSettingsCancel = document.getElementById('btn-modal-settings-cancel');
    dom.btnModalSettingsSave = document.getElementById('btn-modal-settings-save');
    dom.modalGeminiKey = document.getElementById('modal-gemini-key');
    dom.modalXaiKey = document.getElementById('modal-xai-key');
    dom.modalDefaultProvider = document.getElementById('modal-default-provider');
    dom.modalDefaultRatio = document.getElementById('modal-default-ratio');

    // Window controls
    dom.btnMinimize = document.getElementById('btn-minimize');
    dom.btnMaximize = document.getElementById('btn-maximize');
    dom.btnClose = document.getElementById('btn-close');

    // Author link
    dom.linkAuthor = document.getElementById('link-author');
}

// ── INITIALIZATION ──

async function init() {
    cacheDom();
    bindEvents();
    bindIpcEvents();

    const [settingsResult, providersResult, depsResult] = await Promise.all([
        api.getSettings(),
        api.getProviders(),
        api.checkDependencies(),
    ]);

    if (settingsResult.success) {
        state.settings = settingsResult.settings;
        state.outputDir = settingsResult.settings.defaultOutputDir || '';
        applySettingsToUI(settingsResult.settings);
    }

    if (providersResult.success) {
        state.providers = providersResult.providers;
        updateProviderDropdowns();
    }

    if (depsResult.success) {
        state.ffmpegAvailable = depsResult.ffmpeg;
        if (!depsResult.ffmpeg) {
            showNotification('ffmpeg not found. Video stitching will be unavailable.', 'warning');
        }
    }

    await loadProjects();
    renderSegments();
    renderTimeline();
    updateStatus();
    updateGenerateButton();
}

// ── EVENT BINDING ──

function bindEvents() {
    // Navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.addEventListener('click', () => {
            switchView(btn.dataset.view);
        });
    });

    // Window controls
    dom.btnMinimize.addEventListener('click', () => api.windowMinimize());
    dom.btnMaximize.addEventListener('click', () => api.windowMaximize());
    dom.btnClose.addEventListener('click', () => api.windowClose());

    // Base style prompt
    dom.inputBaseStyle.addEventListener('input', () => {
        state.baseStylePrompt = dom.inputBaseStyle.value;
        updateGenerateButton();
    });

    // Add segment
    dom.btnAddSegment.addEventListener('click', addSegment);

    // Generate / Cancel
    dom.btnGenerateAll.addEventListener('click', startGeneration);
    dom.btnCancel.addEventListener('click', cancelGeneration);

    // First frame upload
    dom.uploadZone.addEventListener('click', handleFirstFrameUpload);
    dom.uploadZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dom.uploadZone.style.borderColor = 'var(--accent-teal)';
    });
    dom.uploadZone.addEventListener('dragleave', () => {
        dom.uploadZone.style.borderColor = '';
    });
    dom.uploadZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dom.uploadZone.style.borderColor = '';
        const file = e.dataTransfer.files[0];
        if (file && /\.(png|jpe?g|webp)$/i.test(file.name)) {
            setFirstFrame(file.path);
        }
    });

    // Carry frame checkbox
    dom.chkCarryFrame.addEventListener('change', () => {
        state.useLastFrameCarry = dom.chkCarryFrame.checked;
    });

    // Output directory
    dom.btnSelectOutput.addEventListener('click', handleOutputDirSelect);

    // Video navigation
    dom.btnPrevSegment.addEventListener('click', () => navigateSegment(-1));
    dom.btnNextSegment.addEventListener('click', () => navigateSegment(1));
    dom.btnStitch.addEventListener('click', stitchAll);
    dom.btnOpenFolder.addEventListener('click', () => {
        const path = state.finalVideoPath || (state.completedSegments.length > 0 ? state.completedSegments[0].videoPath : null);
        if (path) api.openFileLocation(path);
    });

    // Projects
    dom.btnSaveProject.addEventListener('click', saveCurrentProject);

    // Settings view save
    dom.btnSaveSettings.addEventListener('click', saveSettingsFromView);
    dom.btnSettingsOutputDir.addEventListener('click', async () => {
        const result = await api.selectOutputDir();
        if (result.success) {
            dom.settingsOutputDir.textContent = result.path;
        }
    });

    // Modals
    dom.btnAboutOpen.addEventListener('click', () => showModal('modal-about'));
    dom.btnAboutClose.addEventListener('click', () => hideModal('modal-about'));
    dom.btnSettingsOpen.addEventListener('click', () => {
        syncSettingsToModal();
        showModal('modal-settings');
    });
    dom.btnModalSettingsClose.addEventListener('click', () => hideModal('modal-settings'));
    dom.btnModalSettingsCancel.addEventListener('click', () => hideModal('modal-settings'));
    dom.btnModalSettingsSave.addEventListener('click', saveSettingsFromModal);

    // Close modals on overlay click
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) hideModal(overlay.id);
        });
    });

    // API key visibility toggles
    document.querySelectorAll('.api-key-toggle').forEach((btn) => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.dataset.target);
            if (input) {
                input.type = input.type === 'password' ? 'text' : 'password';
            }
        });
    });

    // Author link
    dom.linkAuthor.addEventListener('click', (e) => {
        e.preventDefault();
        api.openExternal('https://jasonpaulmichaels.co');
    });
}

function bindIpcEvents() {
    api.onGenerationProgress(handleGenerationProgress);
    api.onSegmentComplete(handleSegmentComplete);
    api.onGenerationError(handleGenerationError);
    api.onPipelineComplete(handlePipelineComplete);
    api.onAppError((error) => {
        showNotification('App error: ' + error, 'error');
    });
}

// ── VIEW SWITCHING ──

function switchView(view) {
    state.activeView = view;

    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.view === view);
    });

    document.querySelectorAll('.view').forEach((v) => {
        v.classList.toggle('active', v.id === 'view-' + view);
    });

    if (view === 'projects') {
        loadProjects().then(renderProjects);
    }

    if (view === 'settings') {
        applySettingsToUI(state.settings);
    }
}

// ── SEGMENT MANAGEMENT ──

function addSegment() {
    const defaultProvider = state.settings.defaultProvider || 'veo-3.1';
    const defaultRatio = state.settings.defaultAspectRatio || '9:16';

    state.segments.push({
        id: nextSegmentId++,
        prompt: '',
        providerId: defaultProvider,
        aspectRatio: defaultRatio,
        status: 'idle',
        progress: 0,
        videoPath: null,
        thumbnailPath: null,
        duration: null,
        error: null,
    });

    renderSegments();
    renderTimeline();
    updateStatus();
    updateGenerateButton();
}

function removeSegment(id) {
    if (state.segments.length <= 1) return;
    state.segments = state.segments.filter((s) => s.id !== id);
    renderSegments();
    renderTimeline();
    updateStatus();
    updateGenerateButton();
}

function updateSegment(id, field, value) {
    const seg = state.segments.find((s) => s.id === id);
    if (seg) {
        seg[field] = value;
        if (field === 'providerId' || field === 'aspectRatio') {
            renderTimeline();
        }
        updateGenerateButton();
    }
}

function renderSegments() {
    const container = dom.segmentList;
    container.innerHTML = '';

    state.segments.forEach((seg, idx) => {
        const card = document.createElement('div');
        card.className = 'segment-card';
        card.dataset.id = seg.id;

        const providerOptions = buildProviderOptions(seg.providerId);
        const ratioOptions = buildRatioOptions(seg.aspectRatio);

        card.innerHTML =
            '<div class="segment-card-header">' +
                '<span class="segment-number">Seg ' + (idx + 1) + '</span>' +
                '<div class="segment-controls">' +
                    '<select class="seg-provider" data-id="' + seg.id + '">' + providerOptions + '</select>' +
                    '<select class="seg-ratio" data-id="' + seg.id + '">' + ratioOptions + '</select>' +
                '</div>' +
                (state.segments.length > 1
                    ? '<button class="segment-remove-btn" data-id="' + seg.id + '" title="Remove segment">&#x2715;</button>'
                    : '') +
            '</div>' +
            '<textarea class="segment-prompt segment-prompt-input" data-id="' + seg.id + '" placeholder="Describe this segment...">' +
                escapeHtml(seg.prompt) +
            '</textarea>';

        container.appendChild(card);
    });

    // Bind segment events
    container.querySelectorAll('.seg-provider').forEach((sel) => {
        sel.addEventListener('change', (e) => {
            updateSegment(parseInt(e.target.dataset.id, 10), 'providerId', e.target.value);
        });
    });

    container.querySelectorAll('.seg-ratio').forEach((sel) => {
        sel.addEventListener('change', (e) => {
            updateSegment(parseInt(e.target.dataset.id, 10), 'aspectRatio', e.target.value);
        });
    });

    container.querySelectorAll('.segment-prompt-input').forEach((ta) => {
        ta.addEventListener('input', (e) => {
            updateSegment(parseInt(e.target.dataset.id, 10), 'prompt', e.target.value);
        });
    });

    container.querySelectorAll('.segment-remove-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            removeSegment(parseInt(e.target.closest('.segment-remove-btn').dataset.id, 10));
        });
    });
}

function buildProviderOptions(selected) {
    const knownProviders = [
        { id: 'veo-3.1', name: 'Veo 3.1' },
        { id: 'grok-video', name: 'Grok Video' },
    ];

    // Merge in any dynamically discovered providers
    const merged = [...knownProviders];
    state.providers.forEach((p) => {
        if (!merged.find((m) => m.id === p.id)) {
            merged.push({ id: p.id, name: p.name });
        }
    });

    return merged.map((p) => {
        const sel = p.id === selected ? ' selected' : '';
        return '<option value="' + escapeHtml(p.id) + '"' + sel + '>' + escapeHtml(p.name) + '</option>';
    }).join('');
}

function buildRatioOptions(selected) {
    const ratios = [
        { value: '16:9', label: '16:9' },
        { value: '9:16', label: '9:16' },
        { value: '1:1', label: '1:1' },
    ];

    return ratios.map((r) => {
        const sel = r.value === selected ? ' selected' : '';
        return '<option value="' + r.value + '"' + sel + '>' + r.label + '</option>';
    }).join('');
}

function updateProviderDropdowns() {
    // Re-render segments to pick up any new providers
    renderSegments();
}

// ── TIMELINE ──

function renderTimeline() {
    const container = dom.segmentTimeline;
    container.innerHTML = '';

    state.segments.forEach((seg, idx) => {
        const item = document.createElement('div');
        item.className = 'timeline-item';
        if (seg.status === 'generating') item.className += ' status-generating';
        if (seg.status === 'complete') item.className += ' status-complete';
        if (seg.status === 'error') item.className += ' status-error';
        if (idx === state.playingSegmentIndex) item.className += ' active';
        item.dataset.index = idx;

        const providerClass = seg.providerId.includes('grok') ? 'provider-grok' : 'provider-veo';
        const providerLabel = seg.providerId.includes('grok') ? 'Grok' : 'Veo';

        let statusIcon = '';
        if (seg.status === 'complete') statusIcon = '<span class="timeline-status-icon" style="color:var(--success);">&#x2713;</span>';
        if (seg.status === 'error') statusIcon = '<span class="timeline-status-icon" style="color:var(--error);">&#x2717;</span>';
        if (seg.status === 'generating') statusIcon = '<span class="timeline-status-icon" style="color:var(--accent-teal);">&#x25CF;</span>';

        let thumbHtml = '';
        if (seg.thumbnailPath) {
            thumbHtml = '<img class="timeline-thumb" src="file://' + escapeHtml(seg.thumbnailPath) + '" alt="">';
        }

        let progressHtml = '';
        if (seg.status === 'generating' && seg.progress > 0) {
            progressHtml = '<div class="timeline-progress"><div class="timeline-progress-bar" style="width:' + seg.progress + '%;"></div></div>';
        }

        item.innerHTML =
            '<div class="timeline-index">' + (idx + 1) + '</div>' +
            '<div class="timeline-info">' +
                '<div class="timeline-label">' + (seg.prompt ? truncate(seg.prompt, 20) : 'Segment ' + (idx + 1)) + '</div>' +
                '<span class="timeline-provider ' + providerClass + '">' + providerLabel + '</span>' +
            '</div>' +
            thumbHtml +
            statusIcon +
            progressHtml;

        item.addEventListener('click', () => {
            if (seg.status === 'complete' && seg.videoPath) {
                playSegment(idx);
            }
        });

        container.appendChild(item);
    });
}

// ── FIRST FRAME ──

async function handleFirstFrameUpload() {
    if (state.firstFramePath) {
        // Already has image, clicking clears it
        clearFirstFrame();
        return;
    }

    const result = await api.selectImage();
    if (result.success) {
        setFirstFrame(result.path);
    }
}

function setFirstFrame(filePath) {
    state.firstFramePath = filePath;
    dom.uploadZone.classList.add('has-image');
    dom.uploadZone.innerHTML =
        '<img class="upload-preview" src="file://' + escapeHtml(filePath) + '" alt="First frame">' +
        '<button class="upload-clear-btn" id="btn-clear-frame" title="Remove">&#x2715;</button>';

    document.getElementById('btn-clear-frame').addEventListener('click', (e) => {
        e.stopPropagation();
        clearFirstFrame();
    });
}

function clearFirstFrame() {
    state.firstFramePath = null;
    dom.uploadZone.classList.remove('has-image');
    dom.uploadZone.innerHTML =
        '<div class="upload-zone-icon" id="upload-icon">&#x1F3AC;</div>' +
        '<div class="upload-zone-text" id="upload-text">Click to select or drag an image</div>' +
        '<div class="upload-zone-subtext" id="upload-subtext">PNG, JPG, WEBP</div>';
}

// ── OUTPUT DIRECTORY ──

async function handleOutputDirSelect() {
    const result = await api.selectOutputDir();
    if (result.success) {
        state.outputDir = result.path;
        dom.outputDirDisplay.textContent = result.path;
    }
}

// ── GENERATION ──

async function startGeneration() {
    // Validate
    const hasPrompts = state.segments.some((s) => s.prompt.trim().length > 0);
    if (!hasPrompts && !state.baseStylePrompt.trim()) {
        showNotification('Add at least one segment prompt or a base style prompt.', 'warning');
        return;
    }

    state.isGenerating = true;
    state.completedSegments = [];
    state.finalVideoPath = null;
    state.currentSegmentIndex = 0;

    // Reset all segment statuses
    state.segments.forEach((seg) => {
        seg.status = 'idle';
        seg.progress = 0;
        seg.videoPath = null;
        seg.thumbnailPath = null;
        seg.duration = null;
        seg.error = null;
    });

    updateGeneratingUI(true);
    renderTimeline();
    updateStatus();
    hideVideoPlayer();

    const config = {
        segments: state.segments.map((seg) => ({
            prompt: seg.prompt,
            providerId: seg.providerId,
            aspectRatio: seg.aspectRatio,
        })),
        baseStylePrompt: state.baseStylePrompt,
        firstFramePath: state.firstFramePath,
        useLastFrameCarry: state.useLastFrameCarry,
        outputDir: state.outputDir,
        projectName: 'media-gen-' + Date.now(),
    };

    const result = await api.generatePipeline(config);

    if (!result.success && !state.isGenerating) {
        // Was cancelled
        return;
    }

    if (!result.success) {
        showNotification('Generation failed: ' + result.error, 'error');
        state.isGenerating = false;
        updateGeneratingUI(false);
        updateStatus();
    }
}

async function cancelGeneration() {
    state.isGenerating = false;
    await api.cancelGeneration();
    showNotification('Generation cancelled.', 'info');
    updateGeneratingUI(false);
    updateStatus();
}

function handleGenerationProgress(data) {
    const idx = data.segmentIndex;
    if (idx >= 0 && idx < state.segments.length) {
        state.segments[idx].status = 'generating';
        state.segments[idx].progress = data.percent || 0;
        state.currentSegmentIndex = idx;
    }
    renderTimeline();
    updateStatus();
}

function handleSegmentComplete(data) {
    const idx = data.segmentIndex;
    if (idx >= 0 && idx < state.segments.length) {
        state.segments[idx].status = 'complete';
        state.segments[idx].progress = 100;
        state.segments[idx].videoPath = data.videoPath;
        state.segments[idx].thumbnailPath = data.thumbnailPath || null;
        state.segments[idx].duration = data.duration || null;

        state.completedSegments.push({
            index: idx,
            videoPath: data.videoPath,
            thumbnailPath: data.thumbnailPath || null,
            duration: data.duration || null,
        });

        // Auto-play first completed segment
        if (state.completedSegments.length === 1) {
            playSegment(idx);
        }
    }
    renderTimeline();
    updateStatus();
    updateStitchButton();
}

function handleGenerationError(data) {
    const idx = data.segmentIndex;
    if (idx >= 0 && idx < state.segments.length) {
        state.segments[idx].status = 'error';
        state.segments[idx].error = data.error;
    }

    showNotification('Segment ' + (idx + 1) + ' failed: ' + data.error, 'error');
    renderTimeline();
    updateStatus();
}

function handlePipelineComplete(data) {
    state.isGenerating = false;
    state.finalVideoPath = data.finalVideoPath || null;

    updateGeneratingUI(false);
    renderTimeline();
    updateStatus();
    updateStitchButton();

    if (data.finalVideoPath) {
        playFinalVideo();
        showNotification('All segments complete. Final video ready.', 'success');
    } else {
        const completedCount = state.completedSegments.length;
        showNotification(completedCount + ' of ' + state.segments.length + ' segments completed.', 'info');
    }
}

// ── VIDEO PLAYER ──

function playSegment(index) {
    const seg = state.segments[index];
    if (!seg || !seg.videoPath) return;

    state.playingSegmentIndex = index;
    dom.videoPlayer.src = 'file://' + seg.videoPath;
    dom.videoPlayer.style.display = 'block';
    dom.videoPlaceholder.style.display = 'none';
    dom.videoPlayer.play().catch(() => {});

    updateVideoNav();
    renderTimeline();
}

function playFinalVideo() {
    if (!state.finalVideoPath) return;

    state.playingSegmentIndex = -1;
    dom.videoPlayer.src = 'file://' + state.finalVideoPath;
    dom.videoPlayer.style.display = 'block';
    dom.videoPlaceholder.style.display = 'none';
    dom.videoPlayer.play().catch(() => {});

    dom.segmentIndicator.textContent = 'Final';
    dom.btnPrevSegment.disabled = true;
    dom.btnNextSegment.disabled = true;
    dom.btnOpenFolder.classList.remove('hidden');
}

function hideVideoPlayer() {
    dom.videoPlayer.style.display = 'none';
    dom.videoPlayer.src = '';
    dom.videoPlaceholder.style.display = 'flex';
    state.playingSegmentIndex = -1;
    dom.segmentIndicator.textContent = '-';
    dom.btnPrevSegment.disabled = true;
    dom.btnNextSegment.disabled = true;
    dom.btnOpenFolder.classList.add('hidden');
    dom.btnStitch.classList.add('hidden');
}

function navigateSegment(direction) {
    const completedIndices = state.completedSegments.map((c) => c.index).sort((a, b) => a - b);
    if (completedIndices.length === 0) return;

    let currentPos = completedIndices.indexOf(state.playingSegmentIndex);
    if (currentPos === -1) currentPos = 0;

    let nextPos = currentPos + direction;
    if (nextPos < 0) nextPos = 0;
    if (nextPos >= completedIndices.length) nextPos = completedIndices.length - 1;

    playSegment(completedIndices[nextPos]);
}

function updateVideoNav() {
    const completedIndices = state.completedSegments.map((c) => c.index).sort((a, b) => a - b);
    const currentPos = completedIndices.indexOf(state.playingSegmentIndex);

    dom.btnPrevSegment.disabled = currentPos <= 0;
    dom.btnNextSegment.disabled = currentPos >= completedIndices.length - 1;
    dom.segmentIndicator.textContent = 'Seg ' + (state.playingSegmentIndex + 1) + ' / ' + state.segments.length;
    dom.btnOpenFolder.classList.remove('hidden');
}

function updateStitchButton() {
    const completedCount = state.completedSegments.length;
    if (completedCount >= 2 && state.ffmpegAvailable && !state.finalVideoPath) {
        dom.btnStitch.classList.remove('hidden');
    } else {
        dom.btnStitch.classList.add('hidden');
    }
}

async function stitchAll() {
    if (state.completedSegments.length < 2) return;

    const segmentPaths = state.completedSegments
        .sort((a, b) => a.index - b.index)
        .map((c) => c.videoPath);

    const timestamp = Date.now();
    const outputPath = (state.outputDir || '~/Desktop') + '/stitched_' + timestamp + '.mp4';

    dom.btnStitch.disabled = true;
    dom.btnStitch.textContent = 'Stitching...';

    const result = await api.stitchSegments({ segmentPaths, outputPath });

    dom.btnStitch.disabled = false;
    dom.btnStitch.textContent = 'Stitch All';

    if (result.success) {
        state.finalVideoPath = result.outputPath;
        playFinalVideo();
        showNotification('Videos stitched successfully.', 'success');
        dom.btnStitch.classList.add('hidden');
    } else {
        showNotification('Stitch failed: ' + result.error, 'error');
    }
}

// ── UI STATE UPDATES ──

function updateGeneratingUI(generating) {
    if (generating) {
        dom.btnGenerateAll.disabled = true;
        dom.btnGenerateAll.classList.add('hidden');
        dom.btnCancel.classList.remove('hidden');
        dom.btnAddSegment.disabled = true;
    } else {
        dom.btnGenerateAll.classList.remove('hidden');
        dom.btnCancel.classList.add('hidden');
        dom.btnAddSegment.disabled = false;
        updateGenerateButton();
    }
}

function updateGenerateButton() {
    const hasContent = state.segments.some((s) => s.prompt.trim().length > 0) || state.baseStylePrompt.trim().length > 0;
    dom.btnGenerateAll.disabled = !hasContent || state.isGenerating;
}

function updateStatus() {
    const segCount = state.segments.length;
    const completedCount = state.completedSegments.length;

    if (state.isGenerating) {
        dom.statusDot.className = 'status-dot generating';
        const currentIdx = state.currentSegmentIndex + 1;
        dom.statusText.textContent = 'Generating segment ' + currentIdx + ' of ' + segCount + ' | ' + completedCount + ' done';
    } else if (completedCount > 0 && completedCount === segCount) {
        dom.statusDot.className = 'status-dot';
        dom.statusText.textContent = 'Status: Complete | ' + segCount + ' segments';
    } else if (completedCount > 0) {
        dom.statusDot.className = 'status-dot warning';
        dom.statusText.textContent = 'Status: Partial | ' + completedCount + '/' + segCount + ' segments';
    } else {
        dom.statusDot.className = 'status-dot';
        dom.statusText.textContent = 'Status: Ready | ' + segCount + ' segment' + (segCount !== 1 ? 's' : '');
    }
}

// ── NOTIFICATIONS ──

function showNotification(message, type) {
    type = type || 'info';
    const container = dom.toastContainer;

    const iconMap = {
        success: '&#x2713;',
        error: '&#x2717;',
        warning: '&#x26A0;',
        info: '&#x2139;',
    };

    const toast = document.createElement('div');
    toast.className = 'toast toast-' + type;
    toast.innerHTML =
        '<span class="toast-icon">' + (iconMap[type] || iconMap.info) + '</span>' +
        '<span class="toast-message">' + escapeHtml(message) + '</span>';

    container.appendChild(toast);

    const autoRemove = setTimeout(() => {
        dismissToast(toast);
    }, 5000);

    toast.addEventListener('click', () => {
        clearTimeout(autoRemove);
        dismissToast(toast);
    });
}

function dismissToast(toast) {
    toast.classList.add('toast-out');
    setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 200);
}

// ── PROJECTS ──

async function loadProjects() {
    const result = await api.listProjects();
    if (result.success) {
        state.projects = result.projects || [];
    }
}

function renderProjects() {
    const container = dom.projectsContainer;

    if (state.projects.length === 0) {
        container.innerHTML =
            '<div class="projects-empty">' +
                '<div class="projects-empty-icon">&#x1F4C1;</div>' +
                '<div>No saved projects yet</div>' +
            '</div>';
        return;
    }

    container.innerHTML = '<div class="projects-list" id="projects-list"></div>';
    const list = document.getElementById('projects-list');

    state.projects.forEach((proj) => {
        const card = document.createElement('div');
        card.className = 'project-card';

        const name = proj.name || 'Untitled';
        const date = proj.updatedAt ? new Date(proj.updatedAt).toLocaleDateString() : 'Unknown date';
        const segCount = proj.segmentCount || 0;
        const statusLabel = proj.status || 'saved';

        card.innerHTML =
            '<div class="project-info">' +
                '<div class="project-name">' + escapeHtml(name) + '</div>' +
                '<div class="project-meta">' + escapeHtml(date) + ' &middot; ' + segCount + ' segments &middot; ' + escapeHtml(statusLabel) + '</div>' +
            '</div>' +
            '<button class="project-delete-btn" data-name="' + escapeHtml(name) + '" title="Delete project">&#x2715;</button>';

        card.addEventListener('click', (e) => {
            if (e.target.closest('.project-delete-btn')) return;
            loadProjectByName(name);
        });

        card.querySelector('.project-delete-btn').addEventListener('click', async (e) => {
            e.stopPropagation();
            const projName = e.target.closest('.project-delete-btn').dataset.name;
            const result = await api.deleteProject(projName);
            if (result.success) {
                showNotification('Project deleted.', 'info');
                await loadProjects();
                renderProjects();
            } else {
                showNotification('Delete failed: ' + result.error, 'error');
            }
        });

        list.appendChild(card);
    });
}

async function saveCurrentProject() {
    const name = prompt('Project name:');
    if (!name || !name.trim()) return;

    const project = {
        name: name.trim(),
        segments: state.segments.map((s) => ({
            prompt: s.prompt,
            providerId: s.providerId,
            aspectRatio: s.aspectRatio,
        })),
        baseStylePrompt: state.baseStylePrompt,
        firstFramePath: state.firstFramePath,
        useLastFrameCarry: state.useLastFrameCarry,
        outputDir: state.outputDir,
        segmentCount: state.segments.length,
        status: state.completedSegments.length === state.segments.length ? 'complete' : 'draft',
        updatedAt: new Date().toISOString(),
    };

    const result = await api.saveProject(project);
    if (result.success) {
        showNotification('Project saved.', 'success');
        await loadProjects();
        if (state.activeView === 'projects') renderProjects();
    } else {
        showNotification('Save failed: ' + result.error, 'error');
    }
}

async function loadProjectByName(name) {
    const result = await api.loadProject(name);
    if (!result.success) {
        showNotification('Load failed: ' + result.error, 'error');
        return;
    }

    const proj = result.project;

    // Restore state
    state.baseStylePrompt = proj.baseStylePrompt || '';
    state.firstFramePath = proj.firstFramePath || null;
    state.useLastFrameCarry = proj.useLastFrameCarry !== false;
    state.outputDir = proj.outputDir || state.settings.defaultOutputDir || '';
    state.completedSegments = [];
    state.finalVideoPath = null;
    state.isGenerating = false;
    state.currentSegmentIndex = -1;
    state.playingSegmentIndex = -1;

    if (proj.segments && proj.segments.length > 0) {
        state.segments = proj.segments.map((s, i) => ({
            id: nextSegmentId++,
            prompt: s.prompt || '',
            providerId: s.providerId || 'veo-3.1',
            aspectRatio: s.aspectRatio || '9:16',
            status: 'idle',
            progress: 0,
            videoPath: null,
            thumbnailPath: null,
            duration: null,
            error: null,
        }));
    }

    // Apply to UI
    dom.inputBaseStyle.value = state.baseStylePrompt;
    dom.chkCarryFrame.checked = state.useLastFrameCarry;
    dom.outputDirDisplay.textContent = state.outputDir || '~/Desktop';

    if (state.firstFramePath) {
        setFirstFrame(state.firstFramePath);
    } else {
        clearFirstFrame();
    }

    hideVideoPlayer();
    renderSegments();
    renderTimeline();
    updateStatus();
    updateGenerateButton();
    switchView('generate');
    showNotification('Project "' + name + '" loaded.', 'success');
}

// ── SETTINGS ──

function applySettingsToUI(settings) {
    if (!settings) return;

    if (dom.settingsGeminiKey) dom.settingsGeminiKey.value = settings.geminiApiKey || '';
    if (dom.settingsXaiKey) dom.settingsXaiKey.value = settings.xaiApiKey || '';
    if (dom.settingsDefaultProvider) dom.settingsDefaultProvider.value = settings.defaultProvider || 'veo-3.1';
    if (dom.settingsDefaultRatio) dom.settingsDefaultRatio.value = settings.defaultAspectRatio || '16:9';
    if (dom.settingsOutputDir) dom.settingsOutputDir.textContent = settings.defaultOutputDir || '~/Desktop';
    if (dom.outputDirDisplay) dom.outputDirDisplay.textContent = state.outputDir || settings.defaultOutputDir || '~/Desktop';
}

function syncSettingsToModal() {
    dom.modalGeminiKey.value = state.settings.geminiApiKey || '';
    dom.modalXaiKey.value = state.settings.xaiApiKey || '';
    dom.modalDefaultProvider.value = state.settings.defaultProvider || 'veo-3.1';
    dom.modalDefaultRatio.value = state.settings.defaultAspectRatio || '16:9';
}

async function saveSettingsFromView() {
    const newSettings = {
        geminiApiKey: dom.settingsGeminiKey.value.trim(),
        xaiApiKey: dom.settingsXaiKey.value.trim(),
        defaultProvider: dom.settingsDefaultProvider.value,
        defaultAspectRatio: dom.settingsDefaultRatio.value,
        defaultOutputDir: dom.settingsOutputDir.textContent,
    };

    const result = await api.updateSettings(newSettings);
    if (result.success) {
        state.settings = Object.assign({}, state.settings, newSettings);
        if (!state.outputDir) {
            state.outputDir = newSettings.defaultOutputDir;
            dom.outputDirDisplay.textContent = newSettings.defaultOutputDir;
        }
        showNotification('Settings saved.', 'success');
    } else {
        showNotification('Failed to save settings: ' + result.error, 'error');
    }
}

async function saveSettingsFromModal() {
    const newSettings = {
        geminiApiKey: dom.modalGeminiKey.value.trim(),
        xaiApiKey: dom.modalXaiKey.value.trim(),
        defaultProvider: dom.modalDefaultProvider.value,
        defaultAspectRatio: dom.modalDefaultRatio.value,
    };

    const result = await api.updateSettings(newSettings);
    if (result.success) {
        state.settings = Object.assign({}, state.settings, newSettings);
        applySettingsToUI(state.settings);
        hideModal('modal-settings');
        showNotification('Settings saved.', 'success');
    } else {
        showNotification('Failed to save settings: ' + result.error, 'error');
    }
}

// ── MODALS ──

function showModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add('active');
}

function hideModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.remove('active');
}

// ── UTILITY ──

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function truncate(str, maxLen) {
    if (!str) return '';
    if (str.length <= maxLen) return str;
    return str.slice(0, maxLen) + '...';
}

function formatDuration(seconds) {
    if (!seconds || isNaN(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
}

function formatFileSize(bytes) {
    if (!bytes || isNaN(bytes)) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb < 1) return (bytes / 1024).toFixed(1) + ' KB';
    return mb.toFixed(1) + ' MB';
}

// ── BOOT ──

document.addEventListener('DOMContentLoaded', init);
