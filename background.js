// Firefox Telescope - Background Script
// Handles keyboard commands and thumbnail caching

// Clear thumbnail cache on startup (cache strategy B)
browser.runtime.onStartup.addListener(() => {
  clearThumbnailCache();
});

browser.runtime.onInstalled.addListener(() => {
  clearThumbnailCache();
});

// Listen for keyboard command (Ctrl+Shift+F)
browser.commands.onCommand.addListener((command) => {
  if (command === "toggle-telescope") {
    // Get current active tab
    browser.tabs.query({active: true, currentWindow: true})
      .then(tabs => {
        if (tabs.length > 0) {
          // Send message to content script to show UI
          browser.tabs.sendMessage(tabs[0].id, {
            action: "toggle-telescope"
          }).catch(err => {
            console.error("Firefox Telescope: Failed to send message to tab", err);
          });
        }
      })
      .catch(err => {
        console.error("Firefox Telescope: Failed to query tabs", err);
      });
  }
});

// Listen for messages from content script
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "get-tabs") {
    // Query all tabs in current window
    browser.tabs.query({currentWindow: true})
      .then(tabs => {
        // Sort by lastAccessed (most recent at bottom)
        tabs.sort((a, b) => a.lastAccessed - b.lastAccessed);
        
        // Get cached thumbnails for all tabs
        return Promise.all(tabs.map(tab => 
          getCachedThumbnail(tab.id, tab.discarded).then(thumbnail => ({
            id: tab.id,
            title: tab.title,
            url: tab.url,
            favIconUrl: tab.favIconUrl,
            lastAccessed: tab.lastAccessed,
            discarded: tab.discarded,
            thumbnail: thumbnail
          }))
        ));
      })
      .then(tabsWithThumbnails => {
        sendResponse({tabs: tabsWithThumbnails});
      })
      .catch(err => {
        console.error("Firefox Telescope: Failed to get tabs", err);
        sendResponse({tabs: []});
      });
    
    // Keep channel open for async response
    return true;
  }
  
  if (message.action === "capture-thumbnail") {
    // Capture thumbnail for specific tab
    captureThumbnail(message.tabId)
      .then(thumbnail => {
        sendResponse({thumbnail: thumbnail});
      })
      .catch(err => {
        console.error("Firefox Telescope: Failed to capture thumbnail", err);
        sendResponse({thumbnail: null});
      });
    
    return true;
  }
  
  if (message.action === "switch-to-tab") {
    // Switch to the specified tab
    browser.tabs.update(message.tabId, {active: true})
      .then(() => {
        sendResponse({success: true});
      })
      .catch(err => {
        console.error("Firefox Telescope: Failed to switch tab", err);
        sendResponse({success: false, error: err.message});
      });
    
    return true;
  }
  
  if (message.action === "close-tab") {
    // Close the specified tab
    browser.tabs.remove(message.tabId)
      .then(() => {
        sendResponse({success: true});
      })
      .catch(err => {
        console.error("Firefox Telescope: Failed to close tab", err);
        sendResponse({success: false, error: err.message});
      });
    
    return true;
  }
});

// Get cached thumbnail or capture new one
async function getCachedThumbnail(tabId, isDiscarded) {
  const key = `thumbnail-${tabId}`;
  
  try {
    const cached = await browser.storage.local.get(key);
    
    if (cached[key]) {
      return cached[key];
    }
    
    // Don't try to capture unloaded/discarded tabs
    if (isDiscarded) {
      console.debug(`Firefox Telescope: Tab ${tabId} is unloaded, skipping capture`);
      return null;
    }
    
    // Thumbnail not cached, capture it
    return await captureThumbnail(tabId);
  } catch (err) {
    console.error(`Firefox Telescope: Error getting thumbnail for tab ${tabId}`, err);
    return null;
  }
}

// Capture thumbnail for a tab
async function captureThumbnail(tabId) {
  try {
    // Capture tab with PNG format first to check if it's blank
    const dataUrl = await browser.tabs.captureTab(tabId, {
      format: 'png'
    });
    
    // Check if the image is mostly blank/white/black
    const isBlank = await isImageBlank(dataUrl);
    if (isBlank) {
      console.debug(`Firefox Telescope: Skipping blank capture for tab ${tabId}`);
      return null;
    }
    
    // Convert to JPEG and resize to save storage
    const resizedDataUrl = await resizeImage(dataUrl, 800);
    
    // Cache the thumbnail
    const key = `thumbnail-${tabId}`;
    await browser.storage.local.set({[key]: resizedDataUrl});
    
    return resizedDataUrl;
  } catch (err) {
    // Tab may not be capturable (about:*, moz-extension:*, etc.)
    console.debug(`Firefox Telescope: Cannot capture tab ${tabId}`, err.message);
    return null;
  }
}

// Check if an image is mostly blank (white, black, or single color)
function isImageBlank(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      // Use a small sample size to check
      canvas.width = 100;
      canvas.height = 100;
      
      ctx.drawImage(img, 0, 0, 100, 100);
      
      try {
        const imageData = ctx.getImageData(0, 0, 100, 100);
        const data = imageData.data;
        
        let totalBrightness = 0;
        let variance = 0;
        
        // Calculate average brightness
        for (let i = 0; i < data.length; i += 4) {
          const brightness = (data[i] + data[i + 1] + data[i + 2]) / 3;
          totalBrightness += brightness;
        }
        
        const avgBrightness = totalBrightness / (data.length / 4);
        
        // Calculate variance to detect if it's a single color
        for (let i = 0; i < data.length; i += 4) {
          const brightness = (data[i] + data[i + 1] + data[i + 2]) / 3;
          variance += Math.pow(brightness - avgBrightness, 2);
        }
        variance = variance / (data.length / 4);
        
        // If variance is very low, it's likely a blank/single-color page
        // Also check if it's very bright (white) or very dark (black)
        const isBlank = variance < 10 || avgBrightness > 250 || avgBrightness < 5;
        
        resolve(isBlank);
      } catch (err) {
        // If we can't analyze, assume it's ok
        resolve(false);
      }
    };
    
    img.onerror = () => {
      resolve(false);
    };
    
    img.src = dataUrl;
  });
}

// Resize image to target width while maintaining aspect ratio
function resizeImage(dataUrl, targetWidth) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      // Calculate new dimensions
      const aspectRatio = img.height / img.width;
      canvas.width = targetWidth;
      canvas.height = targetWidth * aspectRatio;
      
      // Draw resized image
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      
      // Convert to data URL
      const resizedDataUrl = canvas.toDataURL('image/jpeg', 0.75);
      resolve(resizedDataUrl);
    };
    
    img.onerror = () => {
      reject(new Error('Failed to load image'));
    };
    
    img.src = dataUrl;
  });
}

// Clear all cached thumbnails
async function clearThumbnailCache() {
  try {
    const allItems = await browser.storage.local.get();
    const thumbnailKeys = Object.keys(allItems).filter(key => key.startsWith('thumbnail-'));
    
    if (thumbnailKeys.length > 0) {
      await browser.storage.local.remove(thumbnailKeys);
      console.log(`Firefox Telescope: Cleared ${thumbnailKeys.length} cached thumbnails`);
    }
  } catch (err) {
    console.error("Firefox Telescope: Failed to clear thumbnail cache", err);
  }
}

// Listen for tab close events to clean up thumbnails
browser.tabs.onRemoved.addListener((tabId) => {
  const key = `thumbnail-${tabId}`;
  browser.storage.local.remove(key).catch(err => {
    console.debug("Firefox Telescope: Failed to remove thumbnail", err);
  });
});

// Listen for tab activation to capture thumbnails for previously unloaded tabs
browser.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    // Get the activated tab
    const tab = await browser.tabs.get(activeInfo.tabId);
    
    // Check if this tab doesn't have a cached thumbnail
    const key = `thumbnail-${tab.id}`;
    const cached = await browser.storage.local.get(key);
    
    if (!cached[key] && !tab.discarded && tab.status === 'complete') {
      // Tab is loaded and doesn't have a thumbnail, capture it
      // Wait longer for the page to fully render
      setTimeout(async () => {
        try {
          // Double-check the tab is still active before capturing
          const currentTab = await browser.tabs.get(tab.id);
          if (currentTab.active && currentTab.status === 'complete') {
            await captureThumbnail(tab.id);
            console.log(`Firefox Telescope: Captured thumbnail for activated tab ${tab.id}`);
          }
        } catch (err) {
          console.debug(`Firefox Telescope: Could not capture tab ${tab.id}`, err);
        }
      }, 2000); // Increased delay to 2 seconds
    }
  } catch (err) {
    console.debug("Firefox Telescope: Error in onActivated listener", err);
  }
});

// Listen for tab updates to capture thumbnails when content loads
browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Capture when page is completely loaded and tab is active
  // Also capture when URL changes (navigation to new page)
  if (changeInfo.status === 'complete' && !tab.discarded && tab.active) {
    // Always recapture thumbnail when page loads (URL might have changed)
    // Wait for page to render content
    setTimeout(async () => {
      try {
        // Verify tab is still active before capturing
        const currentTab = await browser.tabs.get(tabId);
        if (currentTab.active && currentTab.status === 'complete') {
          await captureThumbnail(tabId);
          console.log(`Firefox Telescope: Updated thumbnail for tab ${tabId}`);
        }
      } catch (err) {
        console.debug(`Firefox Telescope: Could not capture tab ${tabId}`, err);
      }
    }, 2000); // 2 second delay for page to render
  }
});
