import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '@/stores/store';
import { useNavigate } from 'react-router-dom';
import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';
import { recordPath } from 'helpers/recordRoutes';

// ToDo:
// - Differentiate between physical and stratigraphic relationship types in edge styles
// - let user switch between one or the other similar to iDig

cytoscape.use(dagre);

const RelationshipGraph = ({ rels, currUUID = '', useFilterRows }) => {
  console.log("Render RelationshipGraph");
  const filteredRows = useStore(state => state.filteredRows);
  const setFilteredRows = useStore(state => state.setFilteredRows);
  const selRow = useStore(state => state.selRow);
  const setSelRow = useStore(state => state.setSelRow);

  const navigate = useNavigate();
  const cyRef = useRef(null);
  const cyInstanceRef = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);

  // Resize/refit cytoscape when entering or leaving fullscreen, and when
  // the user presses Escape to leave fullscreen.
  useEffect(() => {
    if (cyInstanceRef.current) {
      // Defer to next frame so the container has its new dimensions.
      requestAnimationFrame(() => {
        try {
          cyInstanceRef.current.resize();
          cyInstanceRef.current.fit(undefined, 30);
        } catch (e) { /* noop */ }
      });
    }
    if (!fullscreen) return;
    const onKey = (e) => { if (e.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  useEffect(() => {
    // console.log("filteredRows: ", filteredRows);
    // console.log("rels: ", rels);
    let relationships = useFilterRows ? filteredRows : rels;
    if (useFilterRows && selRow) {
      currUUID = selRow.uuid;
    }
    if (relationships && relationships.length > 0) {
      // console.log("Relationships: ", relationships);
      const nodesMap = {};
      const elements = [];
      const trenches = new Set();

      // Helper function to add/update node information in nodesMap
      const addNode = (uuid, label, type, trench) => {
        if (!nodesMap[uuid]) {
          nodesMap[uuid] = { id: uuid, label, type, trench };
        } else {
          nodesMap[uuid] = {
            ...nodesMap[uuid],
            label,
            type,
            trench,
          };
        }
        // Track unique trenches
        trenches.add(trench);
      };

      // First, create a unique set of nodes
      relationships.forEach(edge => {
        if (edge.parent_uuid) {
          addNode(edge.parent_uuid, edge.parent, edge.parent_type, edge.trench);
        }
        if (edge.child_uuid) {
          addNode(edge.child_uuid, edge.child, edge.child_type, edge.trench);
        }
      });

      // Add trench parent nodes
      trenches.forEach(trench => {
        elements.push({
          data: {
            id: `trench-${trench}`,
            label: trench,
          },
          classes: 'trench'
        });
      });

      // Convert the nodes into the Cytoscape format and associate with trench parent
      Object.values(nodesMap).forEach(node => {
        elements.push({
          data: {
            id: node.id,
            label: node.label || 'Unassigned',
            type: node.type,
            trench: node.trench,
            parent: `trench-${node.trench}`
          }
        });
      });

      // Then, create the edges
      relationships.forEach(edge => {
        if (edge.parent_uuid && edge.child_uuid) {
          elements.push({
            data: {
              id: edge.uuid,
              source: edge.parent_uuid,
              target: edge.child_uuid,
              relationship: edge.relationship_type || '',
              comment: edge.comment || '',
              label_active: edge.label_active,
              label_passive: edge.label_passive,
              isEqual: edge.label_active === edge.label_passive,
            }
          });
        }
      });
      //console.log("Cytoscape elements: ", elements);
      // Initialize Cytoscape with nodes and edges
      cyInstanceRef.current = cytoscape({
        container: cyRef.current,
        elements,
        style: [ // the stylesheet for the graph
          {
            selector: 'node',
            style: {
              'background-color': node => {
                if (!node.data('type')) return '#e1e1e1';
                if (node.data('id') === currUUID) return '#666';
                return '#9a9a9a';
              },
              'label': 'data(label)',
              'text-valign': 'center',
              'text-halign': 'center',
              'text-events': 'yes',
              'color': '#fff',
              'text-outline-color': node => node.data('id') === currUUID ? '#666' : '#9a9a9a',
              'text-outline-width': '3',
              'shape': node => {
                switch (node.data('type')) {
                  case 'Fill': return 'ellipse';
                  case 'Deposit': return 'ellipse';
                  case 'Surface': return 'diamond';
                  case 'Cut': return 'rectangle';
                  case 'Structure': return 'hexagon';
                  case 'Section': return 'round-rectangle';
                  default: return 'tag';
                }
              },
              'width': '4em',
              'height': '2em'
            }
          },
          {
            selector: ':parent',
            css: {
              'display': 'element',
              'background-opacity': '0',
              'border-width': '3px',
              'border-color': '#666',
              'border-style': 'dashed',
              'border-opacity': '0.5',
              'label': 'data(label)',
              'color': '#666',
              'text-outline-width': '0',
              'text-valign': 'top',
              'text-halign': 'center',
              'text-margin-y': '-0.5em'
            }
          },
          {
            selector: 'edge',
            style: {
              'width': 3,
              'line-color': '#ccc',
              'target-arrow-color': '#ccc',
              'target-arrow-shape': 'vee',
              'arrow-scale': 1.5,
              'curve-style': 'taxi',
              'taxi-direction': 'vertical',
              'taxi-turn-min-distance': 20,
              'label': 'data(label_active)',
              'text-rotation': 'autorotate',
              'padding': 10,
              'font-size': 10,
              'text-wrap': 'wrap',
              'text-max-width': 80,
              'text-background-opacity': 1,
              'text-background-color': '#ffffff',
              'text-background-padding': 2,
              'text-background-shape': 'roundrectangle',
              'color': '#000',
              'edge-text-rotation': 'autorotate',
              'text-valign': 'center',
              'text-halign': 'center'
            }
          }
        ],
        layout: {
          name: 'dagre',
          rankDir: 'TB', // Top-to-bottom
        }
      });

      cyInstanceRef.current.on('tap', 'node', function(event){
        // A node without a type gets `/Context/<uuid>`, which Context.jsx
        // resolves, instead of `/Context/undefined/<uuid>` (#60).
        const path = recordPath('Context', event.target.data('type'), event.target.data('id'));
        if (path) navigate(path);
      });

      return () => {
        // Destroy Cytoscape instance when component unmounts or relationships change
        if (cyInstanceRef.current) {
          cyInstanceRef.current.destroy();
        }
      };
    }
  }, [rels, filteredRows, selRow, useFilterRows, currUUID]);

  return (
    <div
      style={
        fullscreen
          ? {
              position: 'fixed',
              top: 0,
              left: 0,
              width: '100vw',
              height: '100vh',
              background: '#fff',
              zIndex: 1500,
            }
          : { position: 'relative', height: '100%' }
      }
    >
      <Tooltip title={fullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen'}>
        <IconButton
          size="small"
          onClick={() => setFullscreen(f => !f)}
          sx={{
            position: 'absolute',
            top: 4,
            right: 4,
            zIndex: 2,
            background: 'rgba(255,255,255,0.85)',
            '&:hover': { background: 'rgba(255,255,255,1)' },
          }}
        >
          {fullscreen ? <FullscreenExitIcon fontSize="small" /> : <FullscreenIcon fontSize="small" />}
        </IconButton>
      </Tooltip>
      <div style={{ width: '100%', height: '100%' }} ref={cyRef} />
    </div>
  );
};

export default RelationshipGraph;
