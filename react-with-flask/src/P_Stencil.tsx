import { useRef, useState } from 'react';
import { Col, ListGroup, Button, Card, Form } from 'react-bootstrap';
import 'bootstrap/dist/css/bootstrap.min.css';

// TODO: Implement stencil preview and export.
function P_Stencil() {
  const [holes, setHoles] = useState<boolean>(false);
  const [buttonState, setButtonState] = useState<boolean>(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
      const btn = buttonRef.current;
      if (!btn) return;
      
      // Berechnet die exakten Pixel-Koordinaten der Maus innerhalb des Buttons
      const rect = btn.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      // Wandelt die Pixel in Prozentwerte (0-100) um
      const percentX = (x / rect.width) * 100;
      const percentY = (y / rect.height) * 100;
      
      // Schreibt die Werte live in das style-Attribut für das CSS
      btn.style.setProperty('--mouse-x', `${percentX}%`);
      btn.style.setProperty('--mouse-y', `${percentY}%`);
  };

  const handleMouseLeave = () => {
      // Setzt das Licht weich in die harmonische Standard-Nord-West-Position zurück
      const btn = buttonRef.current;
      if (!btn) return;
      btn.style.setProperty('--mouse-x', '30%');
      btn.style.setProperty('--mouse-y', '30%');
  };


  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}>
      {/* LEFT PANEL */}
      <Col md={3} lg={2} className="bg-light border-end p-3 shadow-sm">
        <h5 className="mb-4">Tools</h5>
        <ListGroup variant="flush">
          <ListGroup.Item>
            <Form.Check
              type="switch"
              id="holes-switch"
              label="With holes"
              checked={holes}
              onChange={e => setHoles(e.target.checked)}
            />
          </ListGroup.Item>
          <ListGroup.Item>
            <Button 
              size="sm" 
              className="w-100" 
              onClick={() => console.log('Generate stencil', { holes })}>
              Generate Stencil
            </Button>
          </ListGroup.Item>
        </ListGroup>
      </Col>

      {/* CANVAS */}
      <Col md={6} lg={8} className="position-relative bg-white">
        <h1 className="mb-4">Stencil Creation</h1>
        <Card className="h-100">
          <Card.Body className="d-flex flex-column justify-content-center align-items-center">
            <Card.Text className="text-muted text-center">
              Stencil preview will appear here once you generate a design.
            </Card.Text>
            <div className="w-100" style={{ height: 300, background: '#f8f9fa', borderRadius: 8 }}>
              {/* placeholder */}
              
              <div className="glass-button-socket">
                <button 
                    ref={buttonRef}
                    className={'glass-indented-button'+(buttonState ? ' is-active' : '')}
                    onClick={() => setButtonState(!buttonState)}
                >
                  <span className="glass-icon-gravure">b</span>
                </button>
              </div>
              <div className="glass-button-socket">
                  <button 
                    className={`glass-indented-button ${buttonState ? 'is-active' : ''}`}  
                    onClick={() => setButtonState(!buttonState)}>
                      <span className="glass-icon-gravure">A</span>
                  </button>
              </div>

            </div>
          </Card.Body>
        </Card>
      </Col>

      {/* RIGHT PANEL */}
      <Col md={3} lg={2} className="position-relative bg-light border-end p-3 shadow-sm">
        <h5 className="mb-4">Shapes</h5>
        <ListGroup variant="flush" className="border rounded">
          <ListGroup.Item className="text-muted">No shape selected.</ListGroup.Item>
        </ListGroup>
      </Col>
    </div>
  );
}

export default P_Stencil
