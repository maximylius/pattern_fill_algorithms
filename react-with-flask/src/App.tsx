import type { CSSProperties } from 'react';
import { BrowserRouter, useLocation, Link } from 'react-router-dom';
import { Navbar, Nav, NavDropdown, Container, Row } from 'react-bootstrap';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import './App.css';
import P_ShapesWithZoom from './P_Shapes';
import P_Repetition from './P_Repetition';
import P_Stencil from './P_Stencil';
import { ConfigStoreProvider } from './RandomizerConfigStore';
import FileMenu from './components/FileMenu';

function AppContent() {
  const location = useLocation();
  const path = location.pathname;
  const isMain       = path === '/' || path === '/shapes' || path.startsWith('/shapes/');
  const isRepetition = path === '/repetition' || path.startsWith('/repetition/');
  const isStencil    = path === '/stencil'    || path.startsWith('/stencil/');

  const rowStyle = (active: boolean): CSSProperties => ({
    margin: 0, overflow: 'hidden', flex: '1 1 0', minHeight: 0, flexWrap: 'nowrap',
    display: active ? 'flex' : 'none',
  });

  return (
    <Container fluid className="flex-grow-1 d-flex flex-column" style={{ overflow: 'hidden', padding: 0, minHeight: 0 }}>
      <Row style={rowStyle(isMain)}>       <P_ShapesWithZoom isPageActive={isMain} /></Row>
      <Row style={rowStyle(isRepetition)}> <P_Repetition /></Row>
      <Row style={rowStyle(isStencil)}>    <P_Stencil /></Row>
    </Container>
  );
}

function App() {
  return (
    <ConfigStoreProvider>
    <BrowserRouter>
      <header>
        <Navbar bg="dark" variant="dark" expand="lg" sticky="top">
          <Container>
            <Navbar.Brand as={Link} to="/">PatternCreator</Navbar.Brand>
            <Navbar.Toggle aria-controls="basic-navbar-nav" />
            <Navbar.Collapse id="basic-navbar-nav">
              <Nav className="me-auto align-items-center">
                <FileMenu />
                <Nav.Link as={Link} to="/shapes">Editor</Nav.Link>
                <Nav.Link as={Link} to="/repetition">Repetition Style</Nav.Link>
                <Nav.Link as={Link} to="/stencil">Stencil</Nav.Link>
                <NavDropdown title="Services" id="basic-nav-dropdown">
                  <NavDropdown.Item href="#action/1">Design</NavDropdown.Item>
                  <NavDropdown.Item href="#action/2">Development</NavDropdown.Item>
                  <NavDropdown.Divider />
                  <NavDropdown.Item href="#action/3">Support</NavDropdown.Item>
                </NavDropdown>
              </Nav>
            </Navbar.Collapse>
          </Container>
        </Navbar>
      </header>
      <AppContent />
    </BrowserRouter>
    </ConfigStoreProvider>
  );
}

export default App;
