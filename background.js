let clickInterval = null;
let isRunning = false;
let nextClickTime = 0;
let config = {
    x: null,
    y: null,
    delaySec: 5,
    repeat: false,
    refreshEnabled: false,
    refreshDelay: 2,
    scrollEnabled: false,
    scrollPx: 300,
    tabId: null,
    sendScreenshot: false
};

function sendDiscordLog(title, description, color) {
    chrome.storage.local.get(['discordWebhook'], (data) => {
        if (!data.discordWebhook || !data.discordWebhook.startsWith("http")) return;

        const payload = {
            embeds: [{
                title: title,
                description: description,
                color: color,
                timestamp: new Date().toISOString()
            }]
        };

        fetch(data.discordWebhook, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload)
        }).catch(err => console.error("Discord Webhook Error:", err));
    });
}

function sendDiscordScreenshot(title, description, color, dataUrl) {
    chrome.storage.local.get(['discordWebhook'], (data) => {
        if (!data.discordWebhook || !data.discordWebhook.startsWith("http")) return;

        fetch(dataUrl)
            .then(res => res.blob())
            .then(blob => {
                const formData = new FormData();
                const payload = {
                    embeds: [{
                        title: title,
                        description: description,
                        color: color,
                        timestamp: new Date().toISOString(),
                        image: {
                            url: "attachment://screenshot.png"
                        }
                    }],
                    attachments: [{
                        id: 0,
                        filename: "screenshot.png"
                    }]
                };
                
                formData.append('payload_json', JSON.stringify(payload));
                formData.append('files[0]', blob, 'screenshot.png');
                
                fetch(data.discordWebhook, {
                    method: 'POST',
                    body: formData
                })
                .then(async (response) => {
                    if (!response.ok) {
                        const errText = await response.text();
                        console.error("Discord API Error:", errText);
                    }
                })
                .catch(err => console.error("Discord Webhook Error:", err));
            }).catch(err => console.error("Screenshot fetch error:", err));
    });
}

// Workaround to keep MV3 background script alive during short active intervals
const KEEP_ALIVE_INTERVAL = 20000; 
let keepAliveTimer = setInterval(() => {
    if (isRunning) {
        // Trivial API call to reset the idle worker timer
        chrome.runtime.getPlatformInfo(() => { }); 
    }
}, KEEP_ALIVE_INTERVAL);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === 'SELECTION_MADE') {
        config.x = msg.x;
        config.y = msg.y;
        if (sender.tab) {
            config.tabId = sender.tab.id;
        }
        chrome.storage.local.set({ x: msg.x, y: msg.y, tabId: config.tabId });
        sendDiscordLog("Target Selected", `A new click target was set at **X: ${msg.x}, Y: ${msg.y}**.`, 0x3498db);
        sendResponse({ status: "saved" });
    } 
    else if (msg.action === 'START_TIMER') {
        config.delaySec = msg.delaySec;
        config.repeat = msg.repeat;
        config.refreshEnabled = msg.refreshEnabled;
        config.refreshDelay = msg.refreshDelay;
        config.scrollEnabled = msg.scrollEnabled;
        config.scrollPx = msg.scrollPx;
        config.sendScreenshot = msg.sendScreenshot;
        
        chrome.storage.local.get(['x', 'y', 'tabId'], (data) => {
            if (data.x !== undefined && data.y !== undefined && data.tabId) {
                config.x = data.x;
                config.y = data.y;
                config.tabId = data.tabId;
                startTimer();
                sendResponse({ status: "started" });
            } else {
                sendResponse({ status: "error", message: "No area selected." });
            }
        });
        return true; 
    } 
    else if (msg.action === 'STOP_TIMER') {
        stopTimer("Manually stopped from popup.");
        sendResponse({ status: "stopped" });
    }
    else if (msg.action === 'GET_STATUS') {
        chrome.storage.local.get(['x', 'y'], (data) => {
            sendResponse({ 
                isRunning: isRunning, 
                hasSelection: (data.x !== undefined && data.y !== undefined),
                x: data.x,
                y: data.y,
                nextClickTime: nextClickTime
            });
        });
        return true; 
    }
});

// Support for Hotkey start/stop toggle
chrome.commands.onCommand.addListener((command) => {
    if (command === "toggle-auto-clicker") {
        if (isRunning) {
            stopTimer("Stopped via keyboard shortcut.");
        } else {
            chrome.storage.local.get(['delay', 'repeat', 'refreshEnabled', 'refreshDelay', 'scrollEnabled', 'scrollPx', 'sendScreenshot', 'x', 'y', 'tabId'], (data) => {
                if (data.x !== undefined && data.y !== undefined && data.tabId) {
                    config.x = data.x;
                    config.y = data.y;
                    config.tabId = data.tabId;
                    config.delaySec = data.delay || 5;
                    config.repeat = data.repeat || false;
                    config.refreshEnabled = data.refreshEnabled || false;
                    config.refreshDelay = data.refreshDelay || 2;
                    config.scrollEnabled = data.scrollEnabled || false;
                    config.scrollPx = data.scrollPx || 300;
                    config.sendScreenshot = data.sendScreenshot || false;
                    startTimer();
                }
            });
        }
    }
});

function notifyContentScriptNextClick(targetTime) {
    if (config.tabId && config.x !== undefined && config.y !== undefined) {
        chrome.tabs.sendMessage(config.tabId, {
            action: 'UPDATE_COUNTDOWN',
            targetTime: targetTime,
            x: config.x,
            y: config.y
        }, () => {
            if (chrome.runtime.lastError) {}
        });
    }
}

function startTimer() {
    if (isRunning) stopTimer("Restarting timer with new configuration.");
    isRunning = true;
    
    // Ensure accurate millisecond conversion
    const delayMs = config.delaySec * 1000;
    
    sendDiscordLog("Auto Clicker Started", `**Target:** X: ${config.x}, Y: ${config.y}\n**Delay:** ${config.delaySec}s\n**Repeat:** ${config.repeat ? 'Yes' : 'No'}`, 0x2ecc71);
    
    nextClickTime = Date.now() + delayMs;
    notifyContentScriptNextClick(nextClickTime);
    
    if (config.repeat) {
        clickInterval = setInterval(() => {
            performClick();
            nextClickTime = Date.now() + delayMs;
            notifyContentScriptNextClick(nextClickTime);
        }, delayMs);
    } else {
        clickInterval = setTimeout(() => {
            performClick();
            stopTimer(); // Auto-stop if no repeat
        }, delayMs);
    }
}

function stopTimer(reason = "The auto clicker has been stopped.") {
    if (!isRunning) return;
    isRunning = false;
    nextClickTime = 0;
    if (clickInterval) {
        clearInterval(clickInterval);
        clearTimeout(clickInterval);
        clickInterval = null;
    }
    
    if (config.tabId) {
        chrome.tabs.sendMessage(config.tabId, { action: 'HIDE_COUNTDOWN' }, () => {
            if (chrome.runtime.lastError) {}
        });
    }
    
    sendDiscordLog("Auto Clicker Stopped", reason, 0xe74c3c);
}

function performClick() {
    if (config.tabId && config.x !== undefined && config.y !== undefined) {
        chrome.tabs.sendMessage(config.tabId, {
            action: 'CLICK_AT',
            x: config.x,
            y: config.y
        }, (response) => {
            // Check for execution failures (e.g., target tab closed or navigated)
            if (chrome.runtime.lastError) {
                console.warn("Target tab unavailable. Checking if tab exists.", chrome.runtime.lastError.message);
                chrome.tabs.get(config.tabId, (tab) => {
                    if (chrome.runtime.lastError) {
                        // Tab no longer exists, stop
                        stopTimer("Error: Target tab closed. Auto Clicker stopped.");
                    } else {
                        // Tab exists but might be reloading. Ignore and retry next interval.
                    }
                });
            } else {
                const triggerRefresh = () => {
                    if (config.scrollEnabled && config.scrollPx) {
                        chrome.tabs.sendMessage(config.tabId, {
                            action: 'SCROLL_DOWN',
                            pixels: config.scrollPx
                        }, () => { if(chrome.runtime.lastError){} });
                    }
                    
                    if (config.refreshEnabled) {
                        setTimeout(() => {
                            if (isRunning && config.tabId) {
                                chrome.tabs.reload(config.tabId, () => {
                                    if (chrome.runtime.lastError) {}
                                });
                            }
                        }, config.refreshDelay * 1000);
                    }
                };

                if (config.sendScreenshot) {
                    chrome.tabs.get(config.tabId, (tab) => {
                        if (chrome.runtime.lastError || !tab) {
                            sendDiscordLog("Click Performed", `Successfully clicked at **X: ${config.x}, Y: ${config.y}**. (Screenshot failed: Tab lost)`, 0x9b59b6);
                            triggerRefresh();
                            return;
                        }
                        chrome.tabs.captureVisibleTab(tab.windowId, {format: 'png'}, (dataUrl) => {
                            if (chrome.runtime.lastError || !dataUrl) {
                                sendDiscordLog("Click Performed", `Successfully clicked at **X: ${config.x}, Y: ${config.y}**. (Screenshot failed)`, 0x9b59b6);
                            } else {
                                sendDiscordScreenshot("Click Performed", `Successfully clicked at **X: ${config.x}, Y: ${config.y}**.`, 0x9b59b6, dataUrl);
                            }
                            triggerRefresh();
                        });
                    });
                } else {
                    sendDiscordLog("Click Performed", `Successfully clicked at **X: ${config.x}, Y: ${config.y}**.`, 0x9b59b6);
                    triggerRefresh();
                }
            }
        });
    }
}
