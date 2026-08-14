import { useState } from 'react';
import { Col, ListGroup, Form, Button, Card } from 'react-bootstrap';
import 'bootstrap/dist/css/bootstrap.min.css';

// TODO: Implement repetition preview / transform pipeline.
function P_Repetition() {
  const [spacing, setSpacing] = useState<number>(20);
  const [angle, setAngle] = useState<number>(0);
  const [pattern, setPattern] = useState<string>('grid');
  const [angle1, setAngle1] = useState<number>(0);
  const [angle2, setAngle2] = useState<number>(90);
  const [height, setHeight] = useState<number>(1);
  const [width, setWidth] = useState<number>(1);
  const [transformation, setTransformation] = useState<string>('None');

  return (
    <>
      {/* LEFT PANEL */}
      <Col md={3} lg={2} className="bg-light border-end p-3 shadow-sm">
        <h5 className="mb-4">Tools</h5>
        <ListGroup variant="flush">
          <ListGroup.Item>
            <Form.Label>Spacing</Form.Label>
            <Form.Range
              min={0}
              max={100}
              value={spacing}
              onChange={e => setSpacing(Number(e.target.value))}
            />
            <div className="text-end small">{spacing}px</div>
          </ListGroup.Item>
          <ListGroup.Item>
            <Form.Label>Rotation</Form.Label>
            <Form.Range
              min={0}
              max={360}
              value={angle}
              onChange={e => setAngle(Number(e.target.value))}
            />
            <div className="text-end small">{angle}°</div>
          </ListGroup.Item>
          <ListGroup.Item>
            <Button size="sm" className="w-100" onClick={() => console.log('Apply repetition', { spacing, angle })}>
              Apply Pattern
            </Button>
          </ListGroup.Item>
        </ListGroup>
      </Col>

      {/* CANVAS */}
      <Col md={6} lg={8} className="position-relative bg-white">
        <h1 className="mb-4">Repetition Style</h1>
        <Card className="h-100">
          <Card.Body className="d-flex flex-column justify-content-center align-items-center">
            <Card.Text className="text-muted text-center">
              Repetition preview will appear here once you apply a pattern.
            </Card.Text>
            <div className="w-100" style={{ height: 300, background: '#f8f9fa', borderRadius: 8 }}>
              {/* placeholder */}
            </div>
          </Card.Body>
        </Card>
      </Col>

      {/* RIGHT PANEL */}
      <Col md={3} lg={2} className="position-relative bg-light border-end p-3 shadow-sm">
        <h5 className="mb-4">Pattern</h5>
        <Form.Group className="mb-3">
          <Form.Label>Tiling</Form.Label>
          <Form.Select value={pattern} onChange={e => setPattern(e.target.value)}>
            <option value="grid">Grid</option>
            <option value="hexagon">Hexagon</option>
            <option value="girih tiles">Girih</option>
          </Form.Select>
        </Form.Group>
        <Form.Group className="mb-3">
          <Form.Label>Angle 1</Form.Label>
          <div className="d-flex align-items-center">
            <Form.Range
              min={0}
              max={360}
              value={angle1}
              onChange={e => setAngle1(Math.round(Number(e.target.value) / 45) * 45)}
              className="me-2"
              style={{ flex: 1 }}
            />
            <Form.Control
              type="number"
              min={0}
              max={360}
              value={angle1}
              onChange={e => { const n = Number(e.target.value); if (!isNaN(n)) setAngle1(Math.round(n / 45) * 45); }}
              style={{ width: '70px' }}
            />
          </div>
        </Form.Group>
        <Form.Group className="mb-3">
          <Form.Label>Angle 2</Form.Label>
          <div className="d-flex align-items-center">
            <Form.Range
              min={0}
              max={360}
              value={angle2}
              onChange={e => setAngle2(Math.round(Number(e.target.value) / 45) * 45)}
              className="me-2"
              style={{ flex: 1 }}
            />
            <Form.Control
              type="number"
              min={0}
              max={360}
              value={angle2}
              onChange={e => { const n = Number(e.target.value); if (!isNaN(n)) setAngle2(Math.round(n / 45) * 45); }}
              style={{ width: '70px' }}
            />
          </div>
        </Form.Group>
        <Form.Group className="mb-3">
          <Form.Label>Height</Form.Label>
          <div className="d-flex align-items-center">
            <Form.Control
              type="number"
              min={1e-16}
              max={1e16}
              value={height}
              onChange={e => { const n = Number(e.target.value); if (!isNaN(n)) setHeight(n); }}
              style={{ width: '70px' }}
            />
          </div>
        </Form.Group>
        <Form.Group className="mb-3">
          <Form.Label>Width</Form.Label>
          <div className="d-flex align-items-center">
            <Form.Control
              type="number"
              min={1e-16}
              max={1e16}
              value={width}
              onChange={e => { const n = Number(e.target.value); if (!isNaN(n)) setWidth(n); }}
              style={{ width: '70px' }}
            />
          </div>
        </Form.Group>
        <Form.Group className="mb-3">
          <Form.Label>Transformation</Form.Label>
          <Form.Select value={transformation} onChange={e => setTransformation(e.target.value)}>
            <option value="None">None</option>
            <option value="R90">R90</option>
            <option value="Girih">Girih</option>
          </Form.Select>
        </Form.Group>
      </Col>
    </>
  );
}

export default P_Repetition
