// Firefox Telescope - Popup Script
// Handles the telescope UI in a popup window

(function() {
  'use strict';
  
  // State management
  let telescopeState = {
    tabs: [],
    filteredTabs: [],
    selectedIndex: 0,
    currentWindowId: null
  };
  
  // Initialize on load
  document.addEventListener('DOMContentLoaded', async () => {
    await loadTabs();
    setupEventListeners();
  });
  
  // Load tabs from background
  async function loadTabs() {
    try {
      // Get current window ID
      const currentWindow = await browser.windows.getCurrent();
      telescopeState.currentWindowId = currentWindow.id;
      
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
      
      renderTabList();
      updatePreview();
      
      // Focus search input
      const searchInput = document.getElementById('telescope-search');
      if (searchInput) {
        searchInput.focus();
      }
    } catch (err) {
      console.error("Firefox Telescope: Error loading tabs", err);
    }
  }
  
  // Setup event listeners
  function setupEventListeners() {
    const searchInput = document.getElementById('telescope-search');
    if (!searchInput) return;
    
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
      
      // Adjust selected index if needed
      if (telescopeState.filteredTabs.length > 0) {
        telescopeState.selectedIndex = Math.min(
          telescopeState.selectedIndex, 
          telescopeState.filteredTabs.length - 1
        );
      } else {
        telescopeState.selectedIndex = 0;
      }
      
      renderTabList();
      updatePreview();
    });
    
    // Keyboard navigation
    searchInput.addEventListener('keydown', (e) => {
      // Arrow Down - move selection down
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.min(
            telescopeState.selectedIndex + 1,
            telescopeState.filteredTabs.length - 1
          );
          renderTabList();
          updatePreview();
        }
      }
      // Arrow Up - move selection up
      else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.max(
            telescopeState.selectedIndex - 1, 
            0
          );
          renderTabList();
          updatePreview();
        }
      }
      // Ctrl+J - move selection down (vim-like)
      else if (e.key === 'j' && e.ctrlKey) {
        e.preventDefault();
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.min(
            telescopeState.selectedIndex + 1,
            telescopeState.filteredTabs.length - 1
          );
          renderTabList();
          updatePreview();
        }
      }
      // Ctrl+K - move selection up (vim-like)
      else if (e.key === 'k' && e.ctrlKey) {
        e.preventDefault();
        if (telescopeState.filteredTabs.length > 0) {
          telescopeState.selectedIndex = Math.max(
            telescopeState.selectedIndex - 1, 
            0
          );
          renderTabList();
          updatePreview();
        }
      }
      // Enter - switch to selected tab
      else if (e.key === 'Enter') {
        e.preventDefault();
        switchToSelectedTab();
      }
      // Escape - close telescope
      else if (e.key === 'Escape') {
        e.preventDefault();
        closeWindow();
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
      
      // Hover to highlight
      item.addEventListener('mouseenter', () => {
        telescopeState.selectedIndex = index;
        renderTabList();
        updatePreview();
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
  async function switchToSelectedTab() {
    if (telescopeState.filteredTabs.length === 0) return;
    
    const selectedTab = telescopeState.filteredTabs[telescopeState.selectedIndex];
    if (selectedTab) {
      try {
        await browser.tabs.update(selectedTab.id, {active: true});
        closeWindow();
      } catch (err) {
        console.error("Firefox Telescope: Failed to switch tab", err);
        closeWindow();
      }
    }
  }
  
  // Close the popup window
  function closeWindow() {
    window.close();
  }
  
})();
