// Firefox Telescope - Content Script
// Handles the telescope UI overlay and keyboard navigation

(function() {
  'use strict';
  
  // Prevent multiple instances
  if (window.firefoxTelescopeInjected) {
    return;
  }
  window.firefoxTelescopeInjected = true;
  
  // State management
  let telescopeState = {
    isOpen: false,
    tabs: [],
    filteredTabs: [],
    selectedIndex: 0,
    keydownHandler: null
  };
  
  // Listen for toggle command from background script
  browser.runtime.onMessage.addListener((message) => {
    if (message.action === "toggle-telescope") {
      if (telescopeState.isOpen) {
        closeTelescopeUI();
      } else {
        openTelescopeUI();
      }
    }
  });
  
  // Open the telescope UI
  async function openTelescopeUI() {
    try {
      // Request tabs from background script
      const response = await browser.runtime.sendMessage({action: "get-tabs"});
      
      if (!response || !response.tabs) {
        console.error("Firefox Telescope: Failed to get tabs");
        return;
      }
      
      telescopeState.tabs = response.tabs;
      telescopeState.filteredTabs = response.tabs;
      // Start at most recent tab (bottom of list)
      telescopeState.selectedIndex = Math.max(0, response.tabs.length - 1);
      
      // Create overlay DOM
      createOverlay();
      renderTabList();
      updatePreview();
      
      telescopeState.isOpen = true;
    } catch (err) {
      console.error("Firefox Telescope: Error opening UI", err);
    }
  }
  
  // Create the overlay DOM structure
  function createOverlay() {
    // Remove existing overlay if any
    const existing = document.getElementById('firefox-telescope-overlay');
    if (existing) {
      existing.remove();
    }
    
    // Create overlay
    const overlay = document.createElement('div');
    overlay.id = 'firefox-telescope-overlay';
    overlay.tabIndex = -1; // Make overlay focusable
    overlay.innerHTML = `
      <div class="telescope-container">
        <div class="telescope-left">
          <div id="telescope-tab-list"></div>
        </div>
        <div class="telescope-right">
          <div id="telescope-preview"></div>
        </div>
        <div class="telescope-bottom">
          <input id="telescope-search" type="text" placeholder="Search tabs... (↑↓ navigate, Enter select, Del close tab, Esc close)" autocomplete="off" />
        </div>
      </div>
    `;
    
    document.body.appendChild(overlay);
    
    // Setup event listeners BEFORE focusing
    setupEventListeners();
    
    // Focus search input after a small delay
    setTimeout(() => {
      const searchInput = document.getElementById('telescope-search');
      if (searchInput) {
        searchInput.focus();
      }
    }, 50);
  }
  
  // Setup event listeners for the UI
  function setupEventListeners() {
    const searchInput = document.getElementById('telescope-search');
    const overlay = document.getElementById('firefox-telescope-overlay');
    if (!searchInput || !overlay) return;
    
    // Fuzzy search on input
    searchInput.addEventListener('input', (e) => {
      const query = e.target.value.trim();
      
      if (!query) {
        telescopeState.filteredTabs = telescopeState.tabs;
      } else {
        // Use fuzzysort library for fuzzy search
        const results = fuzzysort.go(query, telescopeState.tabs, {
          keys: ['title', 'url'],
          threshold: -10000, // Show all matches
          limit: 100
        });
        telescopeState.filteredTabs = results.map(r => r.obj);
      }
      
      // Always select the most recent (bottom/last) tab after filtering
      if (telescopeState.filteredTabs.length > 0) {
        telescopeState.selectedIndex = telescopeState.filteredTabs.length - 1;
      } else {
        telescopeState.selectedIndex = 0;
      }
      
      renderTabList();
      updatePreview();
    });
    
    // Global keyboard handler for navigation
    const handleKeydown = (e) => {
      // Only handle if telescope is open
      if (!telescopeState.isOpen) return;
      
      let handled = false;
      
      // Arrow Down - move selection down
      if (e.key === 'ArrowDown') {
        handled = true;
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.min(
            telescopeState.selectedIndex + 1,
            telescopeState.filteredTabs.length - 1
          );
          updateSelectedClasses();
          updatePreview();
        }
      }
      // Arrow Up - move selection up
      else if (e.key === 'ArrowUp') {
        handled = true;
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.max(
            telescopeState.selectedIndex - 1, 
            0
          );
          updateSelectedClasses();
          updatePreview();
        }
      }
      // Ctrl+J - move selection down (vim-like)
      else if (e.key === 'j' && e.ctrlKey) {
        handled = true;
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.min(
            telescopeState.selectedIndex + 1,
            telescopeState.filteredTabs.length - 1
          );
          updateSelectedClasses();
          updatePreview();
        }
      }
      // Ctrl+K - move selection up (vim-like)
      else if (e.key === 'k' && e.ctrlKey) {
        handled = true;
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.max(
            telescopeState.selectedIndex - 1, 
            0
          );
          updateSelectedClasses();
          updatePreview();
        }
      }
      // Enter - switch to selected tab
      else if (e.key === 'Enter') {
        handled = true;
        switchToSelectedTab();
      }
      // Delete - close the selected tab
      else if (e.key === 'Delete') {
        handled = true;
        closeSelectedTab();
      }
      // Escape - close telescope
      else if (e.key === 'Escape') {
        handled = true;
        closeTelescopeUI();
      }
      
      // If we handled the event, prevent it from doing anything else
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };
    
    // Store handler reference for cleanup
    telescopeState.keydownHandler = handleKeydown;
    
    // Attach to document to catch ALL keyboard events
    document.addEventListener('keydown', handleKeydown, true);
    
    // Close on overlay click (outside container)
    overlay.addEventListener('click', (e) => {
      if (e.target.id === 'firefox-telescope-overlay') {
        closeTelescopeUI();
      }
    });
  }
  
  // Render the tab list
  function renderTabList() {
    const listContainer = document.getElementById('telescope-tab-list');
    if (!listContainer) return;
    
    listContainer.innerHTML = '';
    
    if (telescopeState.filteredTabs.length === 0) {
      listContainer.innerHTML = '<div class="telescope-no-results">No tabs found</div>';
      return;
    }
    
    telescopeState.filteredTabs.forEach((tab, index) => {
      const item = document.createElement('div');
      item.className = 'telescope-tab-item';
      item.dataset.tabId = tab.id;
      
      if (index === telescopeState.selectedIndex) {
        item.classList.add('selected');
      }
      
      // Add visual indicator for unloaded tabs
      if (tab.discarded) {
        item.classList.add('unloaded');
      }
      
      // Truncate title
      const maxLength = 80;
      let title = tab.title || 'Untitled';
      if (title.length > maxLength) {
        title = title.substring(0, maxLength) + '...';
      }
      
      // Create favicon element
      const favicon = document.createElement('img');
      favicon.className = 'telescope-favicon';
      if (tab.favIconUrl) {
        favicon.src = tab.favIconUrl;
        favicon.onerror = () => {
          favicon.style.display = 'none';
        };
      } else {
        favicon.style.display = 'none';
      }
      
      // Create title element
      const titleSpan = document.createElement('span');
      titleSpan.className = 'telescope-tab-title';
      titleSpan.textContent = title;
      
      // Add unloaded indicator
      if (tab.discarded) {
        const unloadedBadge = document.createElement('span');
        unloadedBadge.className = 'telescope-unloaded-badge';
        unloadedBadge.textContent = '○';
        unloadedBadge.title = 'Tab not loaded';
        item.appendChild(unloadedBadge);
      }
      
      item.appendChild(favicon);
      item.appendChild(titleSpan);
      
      // Click to select
      item.addEventListener('click', () => {
        telescopeState.selectedIndex = index;
        switchToSelectedTab();
      });
      
      // Hover to highlight (without re-rendering entire list)
      item.addEventListener('mouseenter', () => {
        if (telescopeState.selectedIndex !== index) {
          telescopeState.selectedIndex = index;
          // Just update classes instead of full re-render
          updateSelectedClasses();
          updatePreview();
        }
      });
      
      listContainer.appendChild(item);
    });
    
    // Scroll selected item into view
    const selectedItem = listContainer.children[telescopeState.selectedIndex];
    if (selectedItem && selectedItem.scrollIntoView) {
      selectedItem.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth'
      });
    }
  }
  
  // Update selected classes without re-rendering (faster, preserves DOM)
  function updateSelectedClasses() {
    const listContainer = document.getElementById('telescope-tab-list');
    if (!listContainer) return;
    
    // Remove 'selected' class from all items
    Array.from(listContainer.children).forEach((item, index) => {
      if (index === telescopeState.selectedIndex) {
        item.classList.add('selected');
      } else {
        item.classList.remove('selected');
      }
    });
    
    // Scroll selected item into view
    const selectedItem = listContainer.children[telescopeState.selectedIndex];
    if (selectedItem && selectedItem.scrollIntoView) {
      selectedItem.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth'
      });
    }
  }
  
  // Update the preview pane
  function updatePreview() {
    const previewContainer = document.getElementById('telescope-preview');
    if (!previewContainer) return;
    
    if (telescopeState.filteredTabs.length === 0) {
      previewContainer.innerHTML = '<div class="telescope-no-preview">No preview available</div>';
      return;
    }
    
    const selectedTab = telescopeState.filteredTabs[telescopeState.selectedIndex];
    
    if (selectedTab && selectedTab.thumbnail) {
      previewContainer.innerHTML = `
        <img src="${selectedTab.thumbnail}" alt="Tab preview" class="telescope-preview-img" />
      `;
    } else {
      // Show different message for unloaded tabs
      const message = selectedTab && selectedTab.discarded 
        ? 'Tab not loaded yet<br><small style="opacity: 0.7; font-size: 12px;">Preview will be available after switching to this tab</small>'
        : 'No preview available';
      
      previewContainer.innerHTML = `
        <div class="telescope-no-preview">
          <div class="telescope-no-preview-icon">🔭</div>
          <div>${message}</div>
        </div>
      `;
    }
  }
  
  // Switch to the selected tab
  function switchToSelectedTab() {
    if (telescopeState.filteredTabs.length === 0) return;
    
    const selectedTab = telescopeState.filteredTabs[telescopeState.selectedIndex];
    console.log("Firefox Telescope: Switching to tab", selectedTab);
    
    if (selectedTab) {
      // Content scripts can't use browser.tabs API directly
      // Need to send message to background script
      browser.runtime.sendMessage({
        action: "switch-to-tab",
        tabId: selectedTab.id
      }).then(() => {
        console.log("Firefox Telescope: Switch successful");
        closeTelescopeUI();
      }).catch(err => {
        console.error("Firefox Telescope: Failed to switch tab", err);
        closeTelescopeUI();
      });
    }
  }
  
  // Close the selected tab
  function closeSelectedTab() {
    if (telescopeState.filteredTabs.length === 0) return;
    
    const selectedTab = telescopeState.filteredTabs[telescopeState.selectedIndex];
    console.log("Firefox Telescope: Closing tab", selectedTab);
    
    if (selectedTab) {
      // Send message to background script to close the tab
      browser.runtime.sendMessage({
        action: "close-tab",
        tabId: selectedTab.id
      }).then(() => {
        console.log("Firefox Telescope: Tab closed");
        
        // Remove the closed tab from our lists
        telescopeState.tabs = telescopeState.tabs.filter(tab => tab.id !== selectedTab.id);
        telescopeState.filteredTabs = telescopeState.filteredTabs.filter(tab => tab.id !== selectedTab.id);
        
        // Adjust selection
        if (telescopeState.filteredTabs.length > 0) {
          // Select most recent (last) tab after closing
          telescopeState.selectedIndex = Math.min(
            telescopeState.filteredTabs.length - 1,
            telescopeState.selectedIndex
          );
          // Re-render the list
          renderTabList();
          updatePreview();
        } else {
          // No tabs left, close telescope
          closeTelescopeUI();
        }
      }).catch(err => {
        console.error("Firefox Telescope: Failed to close tab", err);
      });
    }
  }
  
  // Close the telescope UI
  function closeTelescopeUI() {
    const overlay = document.getElementById('firefox-telescope-overlay');
    if (overlay) {
      overlay.remove();
    }
    
    // Remove document-level keyboard handler
    if (telescopeState.keydownHandler) {
      document.removeEventListener('keydown', telescopeState.keydownHandler, true);
      telescopeState.keydownHandler = null;
    }
    
    // Reset state
    telescopeState.isOpen = false;
    telescopeState.tabs = [];
    telescopeState.filteredTabs = [];
    telescopeState.selectedIndex = 0;
  }
  
})();
